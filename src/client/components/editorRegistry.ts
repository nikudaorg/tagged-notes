import type { EditorView } from '@codemirror/view'

/** Live editor views by tab id, so commands can act on the editor of the active tab. */
const views = new Map<string, EditorView>()

export const editorRegistry = {
  set: (tabId: string, view: EditorView) => void views.set(tabId, view),
  delete: (tabId: string, view: EditorView) => {
    if (views.get(tabId) === view) views.delete(tabId)
  },
  get: (tabId: string) => views.get(tabId),
  all: () => [...views.values()],
}
