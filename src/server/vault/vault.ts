import crypto from 'node:crypto'
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  attachmentIdSchema,
  dailyTag,
  normalizeTags,
  noteIdSchema,
  renameWikilinks,
  uniqueName,
  untitledBase,
  wikilinkTargets,
  type HistoryKind,
  type NoteId,
  type NoteMeta,
} from '../../shared'
import { parseNoteFile, serializeNoteFile } from './frontmatter'
import { openStore } from './store'

export const randomId = () => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.randomBytes(12)
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('')
}

type NoteRecord = {
  id: NoteId
  title: string
  fileName: string
  tags: string[]
  created: number
  modified: number
  body: string
  extra: Record<string, unknown>
}

export type VaultEvent =
  | { readonly kind: 'upsert'; readonly note: NoteMeta; readonly bodyChanged: boolean; readonly origin: string | undefined }
  | { readonly kind: 'remove'; readonly id: NoteId }
  | { readonly kind: 'trashChanged' }
  | { readonly kind: 'emptyTagsChanged' }

export type Vault = Awaited<ReturnType<typeof openVault>>

const metaDir = '.notes'
const forbiddenFileChars = /[\\/:*?"<>|\u0000-\u001f]/g

const fileStemFor = (title: string) => {
  const stem = title.replace(forbiddenFileChars, '-').replace(/^\.+/, '').trim().slice(0, 180)
  return stem === '' ? untitledBase : stem
}

const stemOf = (fileName: string) => fileName.replace(/\.md$/i, '')
const sameTags = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')

/**
 * Opens a vault directory: a flat folder of markdown files plus a hidden `.notes` folder
 * for history, trash and attachments. All mutations are serialized through one queue so
 * the in-memory index, the files and the database always move together.
 */
export const openVault = async (root: string) => {
  const dirs = {
    meta: path.join(root, metaDir),
    trash: path.join(root, metaDir, 'trash'),
    attachments: path.join(root, metaDir, 'attachments'),
    tmp: path.join(root, metaDir, 'tmp'),
  }
  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true })
  const store = openStore(path.join(dirs.meta, 'vault.db'))

  const notes = new Map<NoteId, NoteRecord>()
  const byFile = new Map<string, NoteId>()
  /** Last text this process wrote to each file, so the watcher can ignore our own writes. */
  const ownWrites = new Map<string, string>()
  const listeners = new Set<(e: VaultEvent) => void>()

  const emit = (e: VaultEvent) => {
    for (const l of listeners) l(e)
  }

  const metaOf = (r: NoteRecord): NoteMeta => ({
    id: r.id,
    title: r.title,
    tags: [...r.tags],
    created: r.created,
    modified: r.modified,
    size: r.body.length,
  })

  let queue: Promise<unknown> = Promise.resolve()
  /** Every mutation goes through here, one at a time. */
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn)
    queue = run.catch(() => undefined)
    return run
  }

  const fileTaken = (fileName: string, owner: NoteId | undefined) => {
    const holder = byFile.get(fileName.toLowerCase())
    if (holder !== undefined) return holder !== owner
    return fsSync.existsSync(path.join(root, fileName))
  }

  const pickFileName = (title: string, owner: NoteId | undefined) => {
    const stem = uniqueName(fileStemFor(title), (s) => fileTaken(`${s}.md`, owner))
    return `${stem}.md`
  }

  const headerTitle = (r: NoteRecord) => (stemOf(r.fileName) === r.title ? undefined : r.title)

  const writeAtomically = async (target: string, text: string) => {
    const tmp = path.join(dirs.tmp, `${randomId()}.tmp`)
    await fs.writeFile(tmp, text)
    await fs.rename(tmp, target)
  }

  /** Writes the record to its file and refreshes `modified` from the file system. */
  const persist = async (r: NoteRecord) => {
    const text = serializeNoteFile(
      { id: r.id, created: r.created, tags: r.tags, title: headerTitle(r), extra: r.extra },
      r.body,
    )
    ownWrites.set(r.fileName, text)
    const target = path.join(root, r.fileName)
    await writeAtomically(target, text)
    r.modified = (await fs.stat(target)).mtimeMs
  }

  const record = (r: NoteRecord, kind: HistoryKind, ts = Date.now()) =>
    store.appendHistory({ noteId: r.id, ts, kind, title: r.title, tags: r.tags, content: r.body })

  const index = (r: NoteRecord) => {
    notes.set(r.id, r)
    byFile.set(r.fileName.toLowerCase(), r.id)
  }
  const unindex = (r: NoteRecord) => {
    notes.delete(r.id)
    if (byFile.get(r.fileName.toLowerCase()) === r.id) byFile.delete(r.fileName.toLowerCase())
  }

  const dropEmptyTagPlaceholders = (tags: ReadonlyArray<string>) => {
    const names = new Set(store.emptyTags.list().map((t) => t.name))
    const used = tags.filter((t) => names.has(t))
    for (const t of used) store.emptyTags.removeName(t)
    if (used.length > 0) emit({ kind: 'emptyTagsChanged' })
  }

  /**
   * Brings one file on disk in line with the index. Called at startup, by the watcher, and
   * before decisions that must see the latest disk state.
   */
  const reconcileFile = async (fileName: string) => {
    if (!/\.md$/i.test(fileName) || fileName.startsWith('.')) return
    const full = path.join(root, fileName)
    const known = byFile.get(fileName.toLowerCase())
    const text = await fs.readFile(full, 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT' || e.code === 'EISDIR') return undefined
      throw e
    })

    if (text === undefined) {
      const r = known === undefined ? undefined : notes.get(known)
      if (r === undefined) return
      // The file was deleted outside the app. Its history stays in the database.
      unindex(r)
      ownWrites.delete(r.fileName)
      emit({ kind: 'remove', id: r.id })
      return
    }
    if (ownWrites.get(fileName) === text) return

    const parsed = parseNoteFile(text)
    if (parsed.kind === 'invalidFrontmatter') {
      console.warn(`[vault] skipping ${full}: ${parsed.message}`)
      return
    }
    const stat = await fs.stat(full)
    const title = parsed.title ?? stemOf(fileName)
    const existing = parsed.id === undefined ? undefined : notes.get(parsed.id)

    if (existing !== undefined && existing.fileName.toLowerCase() === fileName.toLowerCase()) {
      // Edited outside the app.
      const bodyChanged = existing.body !== parsed.body
      const changed = bodyChanged || existing.title !== title || !sameTags(existing.tags, parsed.tags)
      Object.assign(existing, { title, tags: parsed.tags, body: parsed.body, extra: parsed.extra, modified: stat.mtimeMs, fileName })
      ownWrites.set(fileName, text)
      if (changed) {
        record(existing, 'external', stat.mtimeMs)
        emit({ kind: 'upsert', note: metaOf(existing), bodyChanged, origin: undefined })
      }
      return
    }

    const renamedOutside =
      existing !== undefined && !fsSync.existsSync(path.join(root, existing.fileName))
    if (existing !== undefined && renamedOutside) {
      byFile.delete(existing.fileName.toLowerCase())
      Object.assign(existing, { fileName, title, tags: parsed.tags, body: parsed.body, extra: parsed.extra, modified: stat.mtimeMs })
      index(existing)
      ownWrites.set(fileName, text)
      record(existing, 'external', stat.mtimeMs)
      emit({ kind: 'upsert', note: metaOf(existing), bodyChanged: true, origin: undefined })
      return
    }

    // A file we have not seen: new, imported, or a copy of an existing note carrying its id.
    const id = parsed.id !== undefined && existing === undefined ? parsed.id : noteIdSchema.parse(randomId())
    const created = parsed.created ?? (stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs)
    const r: NoteRecord = { id, title, fileName, tags: parsed.tags, created, modified: stat.mtimeMs, body: parsed.body, extra: parsed.extra }
    index(r)
    const needsHeader = parsed.id !== id || parsed.created === undefined
    if (needsHeader) {
      await persist(r)
      // Adding the header is bookkeeping, not an edit: keep the file's original timestamps.
      await fs.utimes(path.join(root, fileName), stat.atime, stat.mtime)
      r.modified = stat.mtimeMs
    } else {
      ownWrites.set(fileName, text)
    }
    // Record the file's state unless history already ends with exactly this state
    // (e.g. a restart), so edits made while the app was not running are captured.
    const last = store.listHistory(id)[0]
    const lastVersion = last === undefined ? undefined : store.getVersion(id, last.seq)
    const unchanged =
      lastVersion?.kind === 'found' &&
      lastVersion.content === r.body &&
      lastVersion.entry.title === r.title &&
      sameTags(lastVersion.entry.tags, r.tags)
    if (!unchanged) record(r, 'external', stat.mtimeMs)
    emit({ kind: 'upsert', note: metaOf(r), bodyChanged: true, origin: undefined })
  }

  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (entry.isFile()) await reconcileFile(entry.name)
  }

  const pending = new Map<string, NodeJS.Timeout>()
  const watcher = fsSync.watch(root, (_event, name) => {
    if (name === null || !/\.md$/i.test(name)) return
    clearTimeout(pending.get(name))
    pending.set(
      name,
      setTimeout(() => {
        pending.delete(name)
        void exclusive(() => reconcileFile(name)).catch((e) => console.error('[vault] reconcile failed', e))
      }, 120),
    )
  })

  const mustGet = (id: NoteId) => {
    const r = notes.get(id)
    if (r === undefined) throw new Error(`note ${id} does not exist`)
    return r
  }

  const titleTaken = (title: string) => {
    const lower = title.toLowerCase()
    for (const r of notes.values()) if (r.title.toLowerCase() === lower) return true
    return false
  }

  const createRecord = async (input: { title: string; tags: ReadonlyArray<string>; body: string; created?: number }) => {
    const id = noteIdSchema.parse(randomId())
    const now = Date.now()
    const r: NoteRecord = {
      id,
      title: input.title,
      fileName: pickFileName(input.title, id),
      tags: normalizeTags(input.tags),
      created: input.created ?? now,
      modified: now,
      body: input.body,
      extra: {},
    }
    index(r)
    await persist(r)
    record(r, 'created', now)
    dropEmptyTagPlaceholders(r.tags)
    emit({ kind: 'upsert', note: metaOf(r), bodyChanged: true, origin: undefined })
    return r
  }

  const updateRecord = async (
    r: NoteRecord,
    change: { title?: string; tags?: ReadonlyArray<string>; body?: string },
    kind: HistoryKind,
    origin: string | undefined,
  ) => {
    const bodyChanged = change.body !== undefined && change.body !== r.body
    const titleChanged = change.title !== undefined && change.title !== r.title
    const tags = change.tags === undefined ? r.tags : normalizeTags(change.tags)
    const tagsChanged = !sameTags(tags, r.tags)
    if (!bodyChanged && !titleChanged && !tagsChanged) return false

    if (titleChanged && change.title !== undefined) {
      const fileName = pickFileName(change.title, r.id)
      if (fileName !== r.fileName) {
        const from = path.join(root, r.fileName)
        byFile.delete(r.fileName.toLowerCase())
        ownWrites.delete(r.fileName)
        await fs.rename(from, path.join(root, fileName))
        r.fileName = fileName
        byFile.set(fileName.toLowerCase(), r.id)
      }
      r.title = change.title
    }
    if (bodyChanged && change.body !== undefined) r.body = change.body
    r.tags = tags
    await persist(r)
    record(r, kind)
    if (tagsChanged) dropEmptyTagPlaceholders(r.tags)
    emit({ kind: 'upsert', note: metaOf(r), bodyChanged, origin })
    return true
  }

  // ---------------------------------------------------------------- queries

  const list = () => [...notes.values()].map(metaOf)

  const get = (id: NoteId) => {
    const r = notes.get(id)
    if (r === undefined) return { kind: 'notFound' } as const
    return { kind: 'found', note: metaOf(r), body: r.body } as const
  }

  const search = (query: string) => {
    const terms = [...query.matchAll(/"([^"]+)"|(\S+)/g)].map((m) => (m[1] ?? m[2] ?? '').toLowerCase()).filter(Boolean)
    const tagTerms = terms.filter((t) => t.startsWith('tag:')).map((t) => t.slice(4))
    const textTerms = terms.filter((t) => !t.startsWith('tag:'))
    if (terms.length === 0) return []
    const results: { note: NoteMeta; score: number; snippet: string; ranges: [number, number][] }[] = []
    for (const r of notes.values()) {
      const lowerTags = r.tags.map((t) => t.toLowerCase())
      if (!tagTerms.every((t) => lowerTags.includes(t))) continue
      const title = r.title.toLowerCase()
      const body = r.body.toLowerCase()
      if (!textTerms.every((t) => title.includes(t) || body.includes(t))) continue
      const score = textTerms.reduce((s, t) => s + (title.includes(t) ? 10 : 0) + (title === t ? 20 : 0) + (body.includes(t) ? 1 : 0), 0)
      const first = textTerms.map((t) => body.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0]
      const start = first === undefined ? 0 : Math.max(0, first - 60)
      const end = Math.min(r.body.length, start + 180)
      const snippet = (start > 0 ? '…' : '') + r.body.slice(start, end).replace(/\s+/g, ' ') + (end < r.body.length ? '…' : '')
      const lowerSnippet = snippet.toLowerCase()
      const ranges: [number, number][] = []
      for (const t of textTerms) {
        for (let i = lowerSnippet.indexOf(t); i >= 0; i = lowerSnippet.indexOf(t, i + t.length)) ranges.push([i, i + t.length])
      }
      results.push({ note: metaOf(r), score, snippet, ranges: ranges.sort((a, b) => a[0] - b[0]) })
    }
    return results.sort((a, b) => b.score - a.score || b.note.modified - a.note.modified).slice(0, 300)
  }

  const backlinks = (id: NoteId) => {
    const target = mustGet(id).title.toLowerCase()
    return [...notes.values()]
      .filter((r) => r.id !== id && wikilinkTargets(r.body).some((t) => t.toLowerCase() === target))
      .map(metaOf)
  }

  const history = (id: NoteId) => store.listHistory(id)
  const version = (id: NoteId, seq: number) => store.getVersion(id, seq)

  const trashList = () => store.trash.list()
  const emptyTags = () => store.emptyTags.list()

  // ---------------------------------------------------------------- mutations

  const create = (input: { title: string | undefined; tags: ReadonlyArray<string>; body: string }) =>
    exclusive(async () => {
      const title = input.title ?? uniqueName(untitledBase, titleTaken)
      return metaOf(await createRecord({ title, tags: input.tags, body: input.body }))
    })

  /** Opens today's daily note, creating it when it does not exist yet. */
  const daily = (date: string) =>
    exclusive(async () => {
      const found = [...notes.values()].find((r) => r.title === date && r.tags.includes(dailyTag))
      if (found !== undefined) return metaOf(found)
      return metaOf(await createRecord({ title: date, tags: [dailyTag], body: '' }))
    })

  const save = (id: NoteId, body: string, origin: string) =>
    exclusive(async () => {
      const r = mustGet(id)
      await updateRecord(r, { body }, 'edited', origin)
      return metaOf(r)
    })

  /** Renames a note and, when the old title was unambiguous, rewrites `[[links]]` in other notes. */
  const rename = (id: NoteId, title: string) =>
    exclusive(async () => {
      const r = mustGet(id)
      const oldTitle = r.title
      if (oldTitle === title) return { note: metaOf(r), linksUpdated: 0 }
      const ambiguous = [...notes.values()].some((o) => o.id !== id && o.title.toLowerCase() === oldTitle.toLowerCase())
      await updateRecord(r, { title }, 'renamed', undefined)
      let linksUpdated = 0
      if (!ambiguous) {
        for (const other of notes.values()) {
          if (other.id === id) continue
          const body = renameWikilinks(other.body, oldTitle, title)
          if (body !== other.body && (await updateRecord(other, { body }, 'linksUpdated', undefined))) linksUpdated++
        }
      }
      return { note: metaOf(r), linksUpdated }
    })

  const setTags = (id: NoteId, tags: ReadonlyArray<string>) =>
    exclusive(async () => {
      const r = mustGet(id)
      await updateRecord(r, { tags }, 'tagged', undefined)
      return metaOf(r)
    })

  /** Adds and removes tags on many notes in one step (drag and drop, bulk tagging). */
  const retag = (ids: ReadonlyArray<NoteId>, add: ReadonlyArray<string>, remove: ReadonlyArray<string>) =>
    exclusive(async () => {
      const removeSet = new Set(remove)
      for (const id of ids) {
        const r = mustGet(id)
        const tags = [...r.tags.filter((t) => !removeSet.has(t)), ...add]
        await updateRecord(r, { tags }, 'tagged', undefined)
      }
    })

  const renameTag = (from: string, to: string) =>
    exclusive(async () => {
      for (const r of notes.values()) {
        if (!r.tags.includes(from)) continue
        await updateRecord(r, { tags: r.tags.map((t) => (t === from ? to : t)) }, 'tagged', undefined)
      }
      const placeholders = store.emptyTags.list().filter((t) => t.name === from)
      store.emptyTags.removeName(from)
      for (const p of placeholders) store.emptyTags.add(to, p.parent)
      emit({ kind: 'emptyTagsChanged' })
    })

  /** Removes a tag from every note in `scope` (all notes when scope is empty). Notes themselves stay. */
  const removeTagEverywhere = (tag: string, scope: ReadonlyArray<string>) =>
    exclusive(async () => {
      for (const r of notes.values()) {
        if (!r.tags.includes(tag) || !scope.every((s) => r.tags.includes(s))) continue
        await updateRecord(r, { tags: r.tags.filter((t) => t !== tag) }, 'tagged', undefined)
      }
      if (scope.length === 0) store.emptyTags.removeName(tag)
      emit({ kind: 'emptyTagsChanged' })
    })

  const addEmptyTag = (name: string, parent: ReadonlyArray<string>) =>
    exclusive(async () => {
      store.emptyTags.add(name, parent)
      emit({ kind: 'emptyTagsChanged' })
    })

  /** Copies notes. Each copy keeps the original's tags plus `extraTags`. */
  const duplicate = (ids: ReadonlyArray<NoteId>, extraTags: ReadonlyArray<string>) =>
    exclusive(async () => {
      const created: NoteMeta[] = []
      for (const id of ids) {
        const r = mustGet(id)
        const title = uniqueName(`${r.title} copy`, titleTaken)
        created.push(metaOf(await createRecord({ title, tags: [...r.tags, ...extraTags], body: r.body })))
      }
      return created
    })

  /**
   * The single place that decides between trash and permanent deletion.
   * Permanent deletion only happens when, after re-reading the file from disk, the note is
   * still exactly as created: the creation event is its only history entry, that event had an
   * empty body, and the current title, tags and body match it. Everything else goes to trash.
   */
  const deleteOrTrash = (ids: ReadonlyArray<NoteId>) =>
    exclusive(async () => {
      const outcomes: { id: NoteId; outcome: 'trashed' | 'deleted' }[] = []
      for (const id of ids) {
        const before = mustGet(id)
        await reconcileFile(before.fileName)
        const r = notes.get(id)
        if (r === undefined) continue
        const creation = store.creationIfPristine(id)
        const pristine =
          creation.kind === 'pristine' &&
          r.body === '' &&
          r.title === creation.title &&
          sameTags(r.tags, creation.tags)

        unindex(r)
        ownWrites.delete(r.fileName)
        if (pristine) {
          await fs.rm(path.join(root, r.fileName))
          store.purgeNote(id)
          outcomes.push({ id, outcome: 'deleted' })
        } else {
          await fs.rename(path.join(root, r.fileName), path.join(dirs.trash, `${id}.md`))
          store.trash.add(id, r.title, r.tags, Date.now())
          outcomes.push({ id, outcome: 'trashed' })
        }
        emit({ kind: 'remove', id })
      }
      emit({ kind: 'trashChanged' })
      return outcomes
    })

  const restoreFromTrash = (id: NoteId) =>
    exclusive(async () => {
      const text = await fs.readFile(path.join(dirs.trash, `${id}.md`), 'utf8')
      const parsed = parseNoteFile(text)
      if (parsed.kind !== 'parsed') throw new Error(`trashed note ${id} has unreadable frontmatter`)
      const title = parsed.title ?? store.trash.list().find((t) => t.noteId === id)?.title ?? untitledBase
      const r: NoteRecord = {
        id,
        title,
        fileName: pickFileName(title, id),
        tags: parsed.tags,
        created: parsed.created ?? Date.now(),
        modified: Date.now(),
        body: parsed.body,
        extra: parsed.extra,
      }
      index(r)
      await persist(r)
      await fs.rm(path.join(dirs.trash, `${id}.md`))
      store.trash.remove(id)
      record(r, 'untrashed')
      emit({ kind: 'upsert', note: metaOf(r), bodyChanged: true, origin: undefined })
      emit({ kind: 'trashChanged' })
      return metaOf(r)
    })

  /** Permanently deletes trashed notes and their history. */
  const purge = (ids: ReadonlyArray<NoteId>) =>
    exclusive(async () => {
      for (const id of ids) {
        await fs.rm(path.join(dirs.trash, `${id}.md`), { force: true })
        store.purgeNote(id)
      }
      emit({ kind: 'trashChanged' })
    })

  /** Restoring a version appends a new history entry; nothing is ever removed from history. */
  const restoreVersion = (id: NoteId, seq: number) =>
    exclusive(async () => {
      const r = mustGet(id)
      const v = store.getVersion(id, seq)
      if (v.kind === 'notFound') return { kind: 'versionNotFound' } as const
      await updateRecord(r, { body: v.content }, 'restored', undefined)
      return { kind: 'restored', note: metaOf(r) } as const
    })

  const attach = (file: { name: string; mime: string; data: Uint8Array }) =>
    exclusive(async () => {
      const id = attachmentIdSchema.parse(randomId())
      const safeName = file.name.replace(forbiddenFileChars, '-').replace(/^\.+/, '') || 'file'
      const relPath = path.posix.join(metaDir, 'attachments', id, safeName)
      await fs.mkdir(path.join(dirs.attachments, id), { recursive: true })
      await fs.writeFile(path.join(root, relPath), file.data)
      store.attachments.add({ id, name: safeName, mime: file.mime, size: file.data.byteLength, created: Date.now(), relPath })
      return { id, name: safeName, mime: file.mime, relPath }
    })

  /** Resolves a vault-relative path for serving, refusing anything outside the vault or inside private folders. */
  const resolveServable = (relPath: string) => {
    const full = path.resolve(root, relPath)
    const rel = path.relative(root, full)
    if (rel.startsWith('..') || path.isAbsolute(rel)) return { kind: 'forbidden' } as const
    const first = rel.split(path.sep)[0] ?? ''
    const allowed = rel.startsWith(path.join(metaDir, 'attachments') + path.sep) || !first.startsWith('.')
    return allowed ? ({ kind: 'ok', path: full } as const) : ({ kind: 'forbidden' } as const)
  }

  const subscribe = (listener: (e: VaultEvent) => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }

  const dispose = async () => {
    watcher.close()
    await queue
    store.close()
  }

  return {
    root,
    list,
    get,
    search,
    backlinks,
    history,
    version,
    trashList,
    emptyTags,
    create,
    daily,
    save,
    rename,
    setTags,
    retag,
    renameTag,
    removeTagEverywhere,
    addEmptyTag,
    duplicate,
    deleteOrTrash,
    restoreFromTrash,
    purge,
    restoreVersion,
    attach,
    resolveServable,
    subscribe,
    dispose,
  }
}
