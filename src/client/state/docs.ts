import type { ChangeSet } from '@codemirror/state'
import { appBase, clientId, trpc } from '../api'
import type { NoteId, VaultId } from '../../shared'

/**
 * Bodies of opened notes, shared by every editor in this window. Editors showing the same
 * note forward their changes to each other through here; saving is debounced per note.
 */
export type DocUpdate =
  | { readonly kind: 'changes'; readonly changes: ChangeSet; readonly source: string }
  | { readonly kind: 'reset'; readonly body: string }

type Doc = {
  body: string
  saved: string
  listeners: Set<(u: DocUpdate) => void>
  timer: ReturnType<typeof setTimeout> | undefined
  firstPendingAt: number | undefined
  saving: Promise<void>
}

const saveDelay = 700
const maxSaveDelay = 4000

export type Docs = ReturnType<typeof createDocs>

export const createDocs = (vaultId: VaultId, onSaveError: (e: unknown) => void) => {
  const docs = new Map<NoteId, Doc>()
  const loading = new Map<NoteId, Promise<Doc | undefined>>()

  const load = (id: NoteId): Promise<Doc | undefined> => {
    const existing = docs.get(id)
    if (existing !== undefined) return Promise.resolve(existing)
    const pending = loading.get(id)
    if (pending !== undefined) return pending
    const p = trpc.notes.get.query({ vaultId, id }).then((r) => {
      loading.delete(id)
      if (r.kind === 'notFound') return undefined
      const doc: Doc = { body: r.body, saved: r.body, listeners: new Set(), timer: undefined, firstPendingAt: undefined, saving: Promise.resolve() }
      docs.set(id, doc)
      return doc
    })
    loading.set(id, p)
    return p
  }

  const peek = (id: NoteId) => docs.get(id)?.body

  const isDirty = (id: NoteId) => {
    const d = docs.get(id)
    return d !== undefined && d.body !== d.saved
  }

  const saveNow = (id: NoteId, doc: Doc) => {
    clearTimeout(doc.timer)
    doc.timer = undefined
    doc.firstPendingAt = undefined
    doc.saving = doc.saving.then(async () => {
      const body = doc.body
      if (body === doc.saved) return
      try {
        await trpc.notes.save.mutate({ vaultId, id, body, origin: clientId })
        doc.saved = body
      } catch (e) {
        onSaveError(e)
      }
    })
    return doc.saving
  }

  const schedule = (id: NoteId, doc: Doc) => {
    clearTimeout(doc.timer)
    const now = Date.now()
    doc.firstPendingAt ??= now
    const wait = Math.min(saveDelay, Math.max(0, doc.firstPendingAt + maxSaveDelay - now))
    doc.timer = setTimeout(() => void saveNow(id, doc), wait)
  }

  /** Records an edit made in one editor and replays it in the others. */
  const edit = (id: NoteId, body: string, changes: ChangeSet, source: string) => {
    const doc = docs.get(id)
    if (doc === undefined) throw new Error(`editing note ${id} that was never loaded`)
    doc.body = body
    for (const l of doc.listeners) l({ kind: 'changes', changes, source })
    schedule(id, doc)
  }

  /** Replaces the body programmatically (e.g. toggling a checkbox from reading view). */
  const replace = (id: NoteId, body: string) => {
    const doc = docs.get(id)
    if (doc === undefined) throw new Error(`replacing note ${id} that was never loaded`)
    doc.body = body
    for (const l of doc.listeners) l({ kind: 'reset', body })
    schedule(id, doc)
  }

  const subscribe = (id: NoteId, listener: (u: DocUpdate) => void) => {
    const doc = docs.get(id)
    if (doc === undefined) throw new Error(`subscribing to note ${id} that was never loaded`)
    doc.listeners.add(listener)
    return () => void doc.listeners.delete(listener)
  }

  /** Waits until pending edits of the given notes (all notes when omitted) are on disk. */
  const flush = async (ids?: ReadonlyArray<NoteId>) => {
    const targets = ids ?? [...docs.keys()]
    await Promise.all(targets.map((id) => {
      const doc = docs.get(id)
      return doc === undefined ? undefined : saveNow(id, doc)
    }))
  }

  /** Best-effort save when the window is closing; regular requests may be cancelled. */
  const flushOnUnload = () => {
    for (const [id, doc] of docs) {
      if (doc.body === doc.saved) continue
      void fetch(`${appBase}api/trpc/notes.save`, {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json', 'x-notes-app': '1' },
        body: JSON.stringify({ vaultId, id, body: doc.body, origin: clientId }),
      })
    }
  }

  /** Another window or an external editor changed the note. Local unsaved edits win; history keeps both. */
  const remoteChanged = async (id: NoteId) => {
    const doc = docs.get(id)
    if (doc === undefined || doc.body !== doc.saved) return
    const r = await trpc.notes.get.query({ vaultId, id })
    if (r.kind === 'notFound' || doc.body !== doc.saved || r.body === doc.body) return
    doc.body = r.body
    doc.saved = r.body
    for (const l of doc.listeners) l({ kind: 'reset', body: r.body })
  }

  const forget = (id: NoteId) => {
    const doc = docs.get(id)
    if (doc !== undefined) clearTimeout(doc.timer)
    docs.delete(id)
  }

  return { load, peek, isDirty, edit, replace, subscribe, flush, flushOnUnload, remoteChanged, forget }
}
