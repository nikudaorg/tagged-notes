import type { NoteId } from '../../shared'

/**
 * What is being dragged inside the app. Browsers only reveal drag data on drop, so the
 * payload lives here for dragover feedback, and a MIME type marks the drag as ours.
 */
export type DragPayload =
  | { readonly kind: 'notes'; readonly items: ReadonlyArray<{ readonly noteId: NoteId; readonly path: ReadonlyArray<string> }> }
  | { readonly kind: 'tag'; readonly path: ReadonlyArray<string> }
  | { readonly kind: 'tab'; readonly tabId: string }

export const dragMime = 'application/x-notes-drag'

let current: DragPayload | undefined

export const startDrag = (e: React.DragEvent, payload: DragPayload, text: string) => {
  current = payload
  e.dataTransfer.setData(dragMime, '1')
  e.dataTransfer.setData('text/plain', text)
  e.dataTransfer.effectAllowed = 'copyMove'
}

export const endDrag = () => {
  current = undefined
}

export const currentDrag = (e: React.DragEvent): DragPayload | undefined =>
  e.dataTransfer.types.includes(dragMime) ? current : undefined

export const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files')

/** Option on macOS, Ctrl elsewhere, turns a move into a copy, as in file managers. */
export const isCopyDrag = (e: React.DragEvent) => (navigator.platform.includes('Mac') ? e.altKey : e.ctrlKey)
