import { clientId, trpc } from '../api'
import type { VaultId } from '../../shared'
import { createDocs, type Docs } from './docs'
import { layout } from './layout'
import { notesStore } from './notes'
import { sidebar } from './sidebar'
import { ui } from './ui'

export type Workspace = { readonly vaultId: VaultId; readonly docs: Docs }

let current: Workspace | undefined

/** The vault this window works on. Only valid after `startWorkspace`. */
export const workspace = (): Workspace => {
  if (current === undefined) throw new Error('workspace used before startWorkspace')
  return current
}

const reload = async (vaultId: VaultId) => {
  const { notes, emptyTags } = await trpc.notes.list.query({ vaultId })
  notesStore.reset(notes, emptyTags)
}

/** Loads the vault index, keeps it live through server events, and restores this window's layout. */
export const startWorkspace = (vaultId: VaultId, openNote: Parameters<typeof layout.persist>[1]) => {
  const docs = createDocs(vaultId, (e) => ui.error(e))
  current = { vaultId, docs }

  layout.persist(`layout:${vaultId}`, openNote)
  sidebar.persist(`sidebar:${vaultId}`)

  trpc.events.subscribe(
    { vaultId },
    {
      onData: (e) => {
        switch (e.kind) {
          case 'ready':
            // Sent on every (re)connect, so a restarted server never leaves us with a stale index.
            void reload(vaultId).catch(ui.error)
            notesStore.bumpTrash()
            return
          case 'upsert':
            notesStore.upsert(e.note)
            if (e.bodyChanged && e.origin !== undefined && e.origin === clientId) return
            if (e.bodyChanged) void docs.remoteChanged(e.note.id)
            return
          case 'remove':
            notesStore.remove(e.id)
            docs.forget(e.id)
            layout.forgetNote(e.id)
            sidebar.set({ selection: sidebar.get().selection.filter((s) => s.kind !== 'note' || s.noteId !== e.id) })
            return
          case 'trashChanged':
            notesStore.bumpTrash()
            return
          case 'emptyTagsChanged':
            void trpc.notes.list.query({ vaultId }).then((r) => notesStore.setEmptyTags(r.emptyTags))
            return
        }
      },
      onError: (e) => ui.error(e),
    },
  )

  addEventListener('pagehide', () => docs.flushOnUnload())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void docs.flush()
  })
  return current
}


