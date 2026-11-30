import { appBase, fileUrl, trpc, uploadFiles } from '../api'
import { createRenderer } from '../markdown'
import {
  layout,
  noteById,
  resolveLink,
  sidebar,
  textSettingsCss,
  ui,
  useUi,
  vaultUrl,
  workspace,
  type OpenTarget,
  type View,
} from '../state'
import { tagsOfSelection } from '../tree'
import { dailyTag, type NoteId, type NoteMeta } from '../../shared'

const vaultId = () => workspace().vaultId

/** One renderer for the whole window. Link resolution reads the live index on every render. */
export const renderMarkdown = (() => {
  let render: ((source: string) => string) | undefined
  return (source: string) => {
    render ??= createRenderer({
      fileUrl: (rel) => fileUrl(vaultId(), rel),
      linkExists: (target) => resolveLink(target) !== undefined,
    })
    return render(source)
  }
})()

/** The tags new and pasted notes receive: whatever is selected in the file tree. */
export const selectedTags = () => tagsOfSelection(sidebar.get().selection)

const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * Note whose inline title should grab focus once it renders in the given tab (new notes start in rename mode).
 * Keyed by note too: a new note opened in the current tab reuses that tab's title element.
 */
let titleFocusRequest: { readonly tabId: string; readonly noteId: NoteId } | undefined
export const takeTitleFocusRequest = (tabId: string, noteId: NoteId) => {
  if (titleFocusRequest?.tabId !== tabId || titleFocusRequest.noteId !== noteId) return false
  titleFocusRequest = undefined
  return true
}

const guard = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await fn()
  } catch (e) {
    ui.error(e)
    return undefined
  }
}

const pluralNotes = (n: number) => (n === 1 ? '1 note' : `${n} notes`)

export const openNote = (id: NoteId, target: OpenTarget = { kind: 'current' }, mode: 'edit' | 'read' = 'edit') =>
  layout.open({ kind: 'note', noteId: id, mode }, target)

export const openInNewWindow = (id: NoteId) =>
  window.open(vaultUrl(vaultId(), id), '_blank', 'popup,width=1000,height=800')

/** Selects a note in the file tree without changing what is expanded. */
const revealInTree = (note: NoteMeta, path: ReadonlyArray<string>) =>
  sidebar.select([{ kind: 'note', path: path.filter((t) => note.tags.includes(t)), noteId: note.id }])

export const createNote = async (options: { tags?: ReadonlyArray<string>; title?: string; body?: string; target?: OpenTarget } = {}) => {
  const tags = options.tags ?? selectedTags()
  const note = await guard(() =>
    trpc.notes.create.mutate({ vaultId: vaultId(), tags: [...tags], body: options.body ?? '', ...(options.title !== undefined ? { title: options.title } : {}) }),
  )
  if (note === undefined) return undefined
  const tabId = openNote(note.id, options.target ?? { kind: 'current' })
  if (options.title === undefined) titleFocusRequest = { tabId, noteId: note.id }
  revealInTree(note, tags)
  return note
}

export const openDailyNote = async (target: OpenTarget = { kind: 'current' }) => {
  const note = await guard(() => trpc.notes.daily.mutate({ vaultId: vaultId(), date: localDate() }))
  if (note === undefined) return
  openNote(note.id, target)
  revealInTree(note, [dailyTag])
}

/** Follows a `[[link]]`; a link to a missing note creates it with the linking note's tags. */
export const followLink = async (target: string, where: 'current' | 'newTab', fromNote: NoteId | undefined) => {
  const found = resolveLink(target)
  const openTarget: OpenTarget = where === 'newTab' ? { kind: 'newTab' } : { kind: 'current' }
  if (found !== undefined) return void openNote(found.id, openTarget)
  const tags = fromNote === undefined ? [] : (noteById(fromNote)?.tags ?? [])
  await createNote({ title: target, tags, target: openTarget })
}

export const createNoteForLink = async (title: string, fromNote: NoteId | undefined) => {
  if (resolveLink(title) !== undefined) return
  const tags = fromNote === undefined ? [] : (noteById(fromNote)?.tags ?? [])
  await guard(() => trpc.notes.create.mutate({ vaultId: vaultId(), title, tags: [...tags], body: '' }))
}

export const renameNote = async (id: NoteId, title: string) => {
  const trimmed = title.trim()
  const note = noteById(id)
  if (note === undefined || trimmed === '' || trimmed === note.title) return true
  if (/[\[\]|#^]/.test(trimmed)) {
    ui.toast('Titles cannot contain [ ] | # ^', { tone: 'error' })
    return false
  }
  const result = await guard(() => trpc.notes.rename.mutate({ vaultId: vaultId(), id, title: trimmed }))
  if (result === undefined) return false
  if (result.linksUpdated > 0) ui.toast(`Updated links in ${pluralNotes(result.linksUpdated)}`)
  return true
}

export const setNoteTags = (id: NoteId, tags: ReadonlyArray<string>) =>
  guard(() => trpc.notes.setTags.mutate({ vaultId: vaultId(), id, tags: [...tags] }))

/**
 * Adds and removes tags on several notes, offering an undo that reverts exactly the changes
 * that happened (a tag a note already had is not removed by undo).
 */
export const retagNotes = async (ids: ReadonlyArray<NoteId>, add: ReadonlyArray<string>, remove: ReadonlyArray<string>, message: string) => {
  const changes = ids.flatMap((id) => {
    const n = noteById(id)
    if (n === undefined) return []
    const added = add.filter((t) => !n.tags.includes(t))
    const removed = remove.filter((t) => n.tags.includes(t) && !add.includes(t))
    return added.length + removed.length === 0 ? [] : [{ id, added, removed }]
  })
  if (changes.length === 0) return
  const ok = await guard(() => trpc.notes.retag.mutate({ vaultId: vaultId(), ids: changes.map((c) => c.id), add: [...add], remove: [...remove] }))
  if (ok === undefined) return
  ui.toast(message, {
    action: {
      label: 'Undo',
      run: () =>
        void guard(async () => {
          for (const c of changes) await trpc.notes.retag.mutate({ vaultId: vaultId(), ids: [c.id], add: c.removed, remove: c.added })
        }),
    },
  })
}

export const copyNotes = (ids: ReadonlyArray<NoteId>) => {
  sidebar.set({ clipboard: ids })
  const links = ids.map((id) => noteById(id)).filter((n) => n !== undefined).map((n) => `[[${n.title}]]`)
  void navigator.clipboard?.writeText(links.join('\n')).catch(() => undefined)
  ui.toast(`Copied ${pluralNotes(ids.length)}`)
}

/** Cmd+V in the file tree: duplicates the copied notes, adding the currently selected tags. */
export const pasteNotes = async () => {
  const ids = sidebar.get().clipboard.filter((id) => noteById(id) !== undefined)
  if (ids.length === 0) return
  const tags = selectedTags()
  const created = await guard(() => trpc.notes.duplicate.mutate({ vaultId: vaultId(), ids: [...ids], extraTags: tags }))
  if (created === undefined) return
  sidebar.select(created.map((n) => ({ kind: 'note', path: tags.filter((t) => n.tags.includes(t)), noteId: n.id })))
  const first = created[0]
  if (created.length === 1 && first !== undefined) openNote(first.id)
}

export const duplicateNotes = async (ids: ReadonlyArray<NoteId>) => {
  const created = await guard(() => trpc.notes.duplicate.mutate({ vaultId: vaultId(), ids: [...ids], extraTags: [] }))
  const first = created?.[0]
  if (first !== undefined) openNote(first.id)
}

/**
 * Delete key. The server decides per note: untouched default notes are deleted, everything
 * else goes to the trash. Pending edits are saved first so the decision sees them.
 */
export const deleteNotes = async (ids: ReadonlyArray<NoteId>) => {
  if (ids.length === 0) return
  await workspace().docs.flush(ids)
  const outcomes = await guard(() => trpc.notes.deleteOrTrash.mutate({ vaultId: vaultId(), ids: [...ids] }))
  if (outcomes === undefined) return
  const trashed = outcomes.filter((o) => o.outcome === 'trashed').map((o) => o.id)
  const deleted = outcomes.length - trashed.length
  const parts = [trashed.length > 0 ? `Moved ${pluralNotes(trashed.length)} to trash` : '', deleted > 0 ? `deleted ${deleted === 1 ? '1 empty note' : `${deleted} empty notes`}` : '']
  const message = parts.filter(Boolean).join(', ')
  ui.toast(message.charAt(0).toUpperCase() + message.slice(1), {
    ...(trashed.length > 0
      ? { action: { label: 'Undo', run: () => void Promise.all(trashed.map((id) => restoreFromTrash(id, false))) } }
      : {}),
  })
}

export const restoreFromTrash = async (id: NoteId, open = true) => {
  const note = await guard(() => trpc.trash.restore.mutate({ vaultId: vaultId(), id }))
  if (note !== undefined && open) openNote(note.id)
}

export const purgeNotes = (ids: ReadonlyArray<NoteId>, what: string) =>
  ui.openModal({
    kind: 'confirm',
    title: 'Delete permanently?',
    message: `${what} and ${ids.length === 1 ? 'its' : 'their'} history will be removed from disk. This cannot be undone.`,
    confirmLabel: 'Delete',
    danger: true,
    onConfirm: () => void guard(() => trpc.trash.purge.mutate({ vaultId: vaultId(), ids: [...ids] })),
  })

export const restoreVersion = async (id: NoteId, seq: number) => {
  await workspace().docs.flush([id])
  const r = await guard(() => trpc.history.restore.mutate({ vaultId: vaultId(), id, seq }))
  if (r?.kind === 'restored') ui.toast('Version restored. The previous state is still in history.')
}

export const renameTag = async (from: string, to: string) => {
  const name = to.trim()
  if (name === '' || name === from) return true
  if (/[,\n]/.test(name)) {
    ui.toast('Tags cannot contain commas', { tone: 'error' })
    return false
  }
  const ok = await guard(() => trpc.tags.rename.mutate({ vaultId: vaultId(), from, to: name }))
  if (ok === undefined) return false
  // Keep the renamed tag expanded and selected where it was.
  const s = sidebar.get()
  const swap = (key: string) => key.split('/').map((p) => (decodeURIComponent(p) === from ? encodeURIComponent(name) : p)).join('/')
  sidebar.set({
    expanded: new Set([...s.expanded].map(swap)),
    selection: s.selection.map((item) => ({ ...item, path: item.path.map((t) => (t === from ? name : t)) })),
  })
  return true
}

export const removeTag = (tag: string, scope: ReadonlyArray<string>, count: number) =>
  ui.openModal({
    kind: 'confirm',
    title: `Remove tag “${tag}”?`,
    message:
      scope.length === 0
        ? `The tag is removed from ${pluralNotes(count)}. The notes themselves stay.`
        : `The tag is removed from the ${pluralNotes(count)} here. The notes themselves stay.`,
    confirmLabel: 'Remove tag',
    danger: false,
    onConfirm: () => void guard(() => trpc.tags.remove.mutate({ vaultId: vaultId(), tag, scope: [...scope] })),
  })

export const addEmptyTag = (name: string, parent: ReadonlyArray<string>) =>
  guard(() => trpc.tags.addEmpty.mutate({ vaultId: vaultId(), name: name.trim(), parent: [...parent] }))

/** Files dropped on the tree: markdown becomes notes, anything else becomes a note holding the attachment. */
export const importFiles = async (files: ReadonlyArray<File>, tags: ReadonlyArray<string>) => {
  const markdown = files.filter((f) => /\.(md|markdown|txt)$/i.test(f.name))
  const others = files.filter((f) => !markdown.includes(f))
  for (const f of markdown) {
    const body = await f.text()
    const title = f.name.replace(/\.(md|markdown|txt)$/i, '').replace(/[\[\]|#^]/g, '-')
    await guard(() => trpc.notes.create.mutate({ vaultId: vaultId(), title: `${title}`, tags: [...tags], body }))
  }
  if (others.length > 0) {
    const uploaded = await guard(() => uploadFiles(vaultId(), others))
    for (const u of uploaded ?? []) {
      const media = /^(image|video|audio)\//.test(u.mime) || /\.pdf$/i.test(u.name)
      const body = `${media ? '!' : ''}[${u.name}](${encodeURI(u.relPath)})\n`
      const title = u.name.replace(/\.[^.]+$/, '').replace(/[\[\]|#^]/g, '-') || 'Attachment'
      await guard(() => trpc.notes.create.mutate({ vaultId: vaultId(), title, tags: [...tags], body }))
    }
  }
  ui.toast(`Imported ${pluralNotes(files.length)}`)
}

export const toggleReading = (tabId: string, view: View) => {
  if (view.kind !== 'note') return
  layout.setView(tabId, { ...view, mode: view.mode === 'edit' ? 'read' : 'edit' })
}

export const openHistory = (id: NoteId, target: OpenTarget = { kind: 'newTab' }) =>
  layout.open({ kind: 'history', noteId: id }, target)

/**
 * Prints the rendered note through a hidden frame; the browser's print dialog saves it as PDF.
 * `\pagebreak` lines become page breaks; on screen the editor stays pageless.
 */
export const exportPdf = async (id: NoteId) => {
  const note = noteById(id)
  if (note === undefined) return
  await workspace().docs.flush([id])
  const r = await guard(() => trpc.notes.get.query({ vaultId: vaultId(), id }))
  if (r === undefined || r.kind !== 'found') return
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.append(frame)
  const doc = frame.contentDocument
  if (doc === null) throw new Error('print frame has no document')
  const styles = [...document.querySelectorAll('style, link[rel="stylesheet"]')].map((el) => el.outerHTML).join('\n')
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  doc.open()
  const textCss = textSettingsCss(useUi.getState().text).map(([name, value]) => `${name}: ${value}`).join('; ')
  doc.write(`<!doctype html><html data-theme="light" style="${textCss}"><head><meta charset="utf-8"><title>${escape(note.title)}</title><base href="${location.origin}${appBase}">${styles}</head>
<body class="print-body"><article class="markdown-rendered print-document"><h1 class="print-title">${escape(note.title)}</h1>${renderMarkdown(r.body)}</article></body></html>`)
  doc.close()
  const loaded = (img: HTMLImageElement) =>
    img.complete
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true })
          img.addEventListener('error', () => resolve(), { once: true })
        })
  await Promise.race([Promise.all([...doc.images].map(loaded)), new Promise((res) => setTimeout(res, 3000))])
  await doc.fonts.ready
  const win = frame.contentWindow
  if (win === null) throw new Error('print frame has no window')
  win.addEventListener('afterprint', () => frame.remove(), { once: true })
  win.focus()
  win.print()
}
