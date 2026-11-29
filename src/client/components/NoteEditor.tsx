import { Annotation, EditorState, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useEffect, useRef } from 'react'
import { createNoteForLink, followLink, renderMarkdown } from '../actions'
import { fileUrl, uploadFiles } from '../api'
import { countText, editorExtensions, refreshLivePreview, type EditorHost } from '../editor'
import { allNotes, layout, resolveLink, ui, useNotes, workspace } from '../state'
import type { NoteId } from '../../shared'
import { editorRegistry } from './editorRegistry'

const remote = Annotation.define<boolean>()

/** Editor states outlive their views so switching tabs keeps undo history, selection and scroll. */
const stateCache = new Map<string, { state: EditorState; scrollTop: number }>()

const reportCounts = (state: EditorState) => {
  const sel = state.selection.main
  const text = sel.empty ? state.doc.toString() : state.sliceDoc(sel.from, sel.to)
  ui.setCounts({ ...countText(text), selection: !sel.empty })
}

export function NoteEditor({ tabId, noteId, active }: { tabId: string; noteId: NoteId; active: boolean }) {
  const parent = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | undefined>(undefined)
  const notes = useNotes((s) => s.notes)

  useEffect(() => {
    const { docs, vaultId } = workspace()
    const key = `${tabId}:${noteId}`
    let cancelled = false
    let unsubscribe: (() => void) | undefined
    let countTimer: ReturnType<typeof setTimeout> | undefined

    const isActiveTab = () => layout.activeTab()?.id === tabId

    const host: EditorHost = {
      fileUrl: (rel) => fileUrl(vaultId, rel),
      linkExists: (target) => resolveLink(target) !== undefined,
      openLink: (target, where) => void followLink(target, where, noteId),
      noteTitles: () => allNotes(useNotes.getState().notes).filter((n) => n.id !== noteId).sort((a, b) => b.modified - a.modified).map((n) => n.title),
      createLinkedNote: (title) => createNoteForLink(title, noteId),
      upload: (files) => uploadFiles(vaultId, files),
      renderMarkdown,
    }

    const onUpdate = EditorView.updateListener.of((u) => {
      if (u.docChanged && !u.transactions.some((t) => t.annotation(remote) === true)) {
        docs.edit(noteId, u.state.doc.toString(), u.changes, key)
      }
      if ((u.docChanged || u.selectionSet || u.focusChanged) && isActiveTab()) {
        clearTimeout(countTimer)
        countTimer = setTimeout(() => reportCounts(u.state), 120)
      }
    })

    void docs.load(noteId).then((doc) => {
      if (cancelled || doc === undefined || parent.current === null) return
      const body = docs.peek(noteId) ?? ''
      const cached = stateCache.get(key)
      const view = new EditorView({
        state: cached?.state ?? EditorState.create({ doc: body, extensions: editorExtensions(host, onUpdate) }),
        parent: parent.current,
      })
      if (cached !== undefined && cached.state.doc.toString() !== body) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: body }, annotations: [remote.of(true), Transaction.addToHistory.of(false)] })
      }
      viewRef.current = view
      editorRegistry.set(tabId, view)
      if (cached !== undefined) {
        const scroller = parent.current.closest('.view-content')
        requestAnimationFrame(() => scroller?.scrollTo({ top: cached.scrollTop }))
      }
      if (isActiveTab()) reportCounts(view.state)

      unsubscribe = docs.subscribe(noteId, (u) => {
        if (u.kind === 'changes') {
          if (u.source === key) return
          if (u.changes.length !== view.state.doc.length) {
            view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: docs.peek(noteId) ?? '' }, annotations: [remote.of(true)] })
            return
          }
          view.dispatch({ changes: u.changes, annotations: [remote.of(true), Transaction.addToHistory.of(false)] })
          return
        }
        if (u.body === view.state.doc.toString()) return
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: u.body },
          annotations: [remote.of(true), Transaction.addToHistory.of(false)],
        })
      })
    })

    return () => {
      cancelled = true
      clearTimeout(countTimer)
      unsubscribe?.()
      const view = viewRef.current
      if (view !== undefined) {
        const scroller = parent.current?.closest('.view-content')
        stateCache.set(key, { state: view.state, scrollTop: scroller?.scrollTop ?? 0 })
        editorRegistry.delete(tabId, view)
        view.destroy()
        viewRef.current = undefined
      }
    }
  }, [tabId, noteId])

  // Re-render links when notes appear or disappear so unresolved links update.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: refreshLivePreview.of(null) })
  }, [notes])

  useEffect(() => {
    const view = viewRef.current
    if (active && view !== undefined) reportCounts(view.state)
  }, [active])

  return <div ref={parent} className="note-editor" />
}

export const focusEditor = (tabId: string, at: 'start' | 'end' | 'keep' = 'keep') => {
  const view = editorRegistry.get(tabId)
  if (view === undefined) return false
  if (at !== 'keep') view.dispatch({ selection: { anchor: at === 'start' ? 0 : view.state.doc.length } })
  view.focus()
  return true
}
