import { create } from 'zustand'
import type { NoteId, NoteMeta } from '../../shared'

export type EmptyTag = { readonly name: string; readonly parent: ReadonlyArray<string> }

type NotesState = {
  readonly status: 'loading' | 'ready'
  readonly notes: Readonly<Record<NoteId, NoteMeta>>
  readonly emptyTags: ReadonlyArray<EmptyTag>
  /** Bumped whenever the trash changes so the trash panel refetches. */
  readonly trashVersion: number
}

export const useNotes = create<NotesState>(() => ({ status: 'loading', notes: {}, emptyTags: [], trashVersion: 0 }))

export const notesStore = {
  get: () => useNotes.getState(),
  reset: (notes: ReadonlyArray<NoteMeta>, emptyTags: ReadonlyArray<EmptyTag>) =>
    useNotes.setState({ status: 'ready', notes: Object.fromEntries(notes.map((n) => [n.id, n])), emptyTags }),
  upsert: (note: NoteMeta) => useNotes.setState((s) => ({ notes: { ...s.notes, [note.id]: note } })),
  remove: (id: NoteId) =>
    useNotes.setState((s) => {
      const { [id]: _removed, ...rest } = s.notes
      return { notes: rest }
    }),
  setEmptyTags: (emptyTags: ReadonlyArray<EmptyTag>) => useNotes.setState({ emptyTags }),
  bumpTrash: () => useNotes.setState((s) => ({ trashVersion: s.trashVersion + 1 })),
}

export const noteById = (id: NoteId): NoteMeta | undefined => useNotes.getState().notes[id]

export const allNotes = (notes: Readonly<Record<NoteId, NoteMeta>>) => Object.values(notes)

/** Resolves a `[[link]]` target: exact title first (case-insensitive); most recently edited wins ties. */
export const resolveLink = (target: string): NoteMeta | undefined => {
  const lower = target.trim().toLowerCase()
  return allNotes(useNotes.getState().notes)
    .filter((n) => n.title.toLowerCase() === lower)
    .sort((a, b) => b.modified - a.modified)[0]
}
