import { useEffect, useRef, useState } from 'react'
import {
  copyNotes,
  deleteNotes,
  exportPdf,
  followLink,
  openHistory,
  openInNewWindow,
  openNote,
  renameNote,
  renderMarkdown,
  takeTitleFocusRequest,
} from '../actions'
import { trpc, uploadFiles } from '../api'
import { insertAttachments } from '../editor'
import { flipToggleLine } from '../markdown'
import { layout, ui, useNotes, useUi, workspace, type View } from '../state'
import type { NoteId, NoteMeta } from '../../shared'
import { editorRegistry } from './editorRegistry'
import { focusEditor, NoteEditor } from './NoteEditor'
import { TagBar } from './TagBar'

export const noteMenu = (noteId: NoteId, tabId: string, view: View) => [
  { kind: 'item', label: view.kind === 'note' && view.mode === 'read' ? 'Edit' : 'Reading view', run: () => view.kind === 'note' && layout.setView(tabId, { ...view, mode: view.mode === 'edit' ? 'read' : 'edit' }) },
  { kind: 'item', label: 'Open to the right', run: () => openNote(noteId, { kind: 'split', edge: 'right' }) },
  { kind: 'item', label: 'Open in new window', run: () => openInNewWindow(noteId) },
  { kind: 'separator' },
  { kind: 'item', label: 'Version history', run: () => openHistory(noteId) },
  { kind: 'item', label: 'Export to PDF', run: () => void exportPdf(noteId) },
  { kind: 'item', label: 'Copy link', run: () => copyNotes([noteId]) },
  { kind: 'item', label: 'Attach file…', run: () => document.querySelector<HTMLInputElement>(`[data-tab="${tabId}"] .attach-input`)?.click() },
  { kind: 'separator' },
  { kind: 'item', label: 'Delete', danger: true, run: () => void deleteNotes([noteId]) },
] as const

/** The title as typed, with whitespace collapsed the way titles are stored. */
const typedTitle = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

function InlineTitle({ note, tabId }: { note: NoteMeta; tabId: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (el !== null && document.activeElement !== el) el.textContent = note.title
  }, [note.title])

  useEffect(() => {
    const el = ref.current
    if (el === null || !takeTitleFocusRequest(tabId, note.id)) return
    el.focus()
    document.getSelection()?.selectAllChildren(el)
  }, [tabId, note.id])

  /** Whether the title text was edited since it was last committed or reset. */
  const edited = useRef(false)

  const commit = async () => {
    const el = ref.current
    if (el === null || !edited.current) return
    edited.current = false
    const value = typedTitle(el)
    if (value === '' || !(await renameNote(note.id, value))) el.textContent = note.title
  }

  // Commit a pending edit when the title goes away without losing focus first (another note opened in this tab).
  useEffect(() => {
    const el = ref.current
    return () => {
      if (el === null || !edited.current) return
      edited.current = false
      const value = typedTitle(el)
      if (value !== '') void renameNote(note.id, value)
    }
  }, [note.id])

  return (
    <div
      ref={ref}
      className="inline-title"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      role="textbox"
      aria-label="Note title"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || (e.key === 'ArrowDown' && !e.shiftKey)) {
          e.preventDefault()
          void commit()
          focusEditor(tabId, 'start')
        }
        if (e.key === 'Escape') {
          edited.current = false
          e.currentTarget.textContent = note.title
          e.currentTarget.blur()
        }
      }}
      onInput={() => (edited.current = true)}
      onBlur={() => void commit()}
      onPaste={(e) => {
        e.preventDefault()
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' '))
      }}
    />
  )
}

function Reading({ noteId }: { noteId: NoteId }) {
  const [body, setBody] = useState<string | undefined>(undefined)
  const notes = useNotes((s) => s.notes)
  useEffect(() => {
    const { docs } = workspace()
    let unsubscribe: (() => void) | undefined
    let cancelled = false
    void docs.load(noteId).then((doc) => {
      if (cancelled || doc === undefined) return
      setBody(docs.peek(noteId) ?? '')
      unsubscribe = docs.subscribe(noteId, () => setBody(docs.peek(noteId) ?? ''))
    })
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [noteId])

  // `notes` is a dependency so links re-resolve when notes are created or renamed.
  const html = useRef({ source: '', notes, html: '' })
  if (body !== undefined && (html.current.source !== body || html.current.notes !== notes)) {
    html.current = { source: body, notes, html: renderMarkdown(body) }
  }

  const onClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement
    const link = target.closest<HTMLElement>('a.internal-link')
    if (link !== null) {
      e.preventDefault()
      void followLink(link.dataset.target ?? '', e.metaKey || e.ctrlKey ? 'newTab' : 'current', noteId)
      return
    }
    if (target instanceof HTMLInputElement && target.classList.contains('task-checkbox')) {
      editSourceLine(target.dataset.line, (text) => text.replace(/\[([ xX])\]/, (_m, c: string) => (c === ' ' ? '[x]' : '[ ]')))
      return
    }
    const toggle = target.closest<HTMLElement>('summary.toggle-title')?.parentElement
    // Links in a toggle's title open as links; the rest of the title opens and closes the toggle.
    if (toggle instanceof HTMLDetailsElement && target.closest('a') === null) {
      // The note holds whether a toggle is open; the re-render after the edit opens or closes it.
      e.preventDefault()
      editSourceLine(toggle.dataset.line, flipToggleLine)
    }
  }

  /** Rewrites one line of the note's source, as numbered by the renderer's `data-line`. */
  const editSourceLine = (lineAttr: string | undefined, edit: (text: string) => string | undefined) => {
    const line = Number(lineAttr)
    const { docs } = workspace()
    const source = docs.peek(noteId)
    if (source === undefined || !Number.isInteger(line) || line < 0) return
    const lines = source.split('\n')
    const text = lines[line]
    const edited = text === undefined ? undefined : edit(text)
    if (edited === undefined) return
    lines[line] = edited
    docs.replace(noteId, lines.join('\n'))
  }

  if (body === undefined) return <div className="reading-skeleton" aria-busy />
  return <div className="markdown-rendered reading-view" onClick={onClick} dangerouslySetInnerHTML={{ __html: html.current.html }} />
}

function Backlinks({ note }: { note: NoteMeta }) {
  const notes = useNotes((s) => s.notes)
  const [links, setLinks] = useState<ReadonlyArray<NoteMeta>>([])
  useEffect(() => setLinks([]), [note.id])
  useEffect(() => {
    const t = setTimeout(() => {
      void trpc.notes.backlinks
        .query({ vaultId: workspace().vaultId, id: note.id })
        .then(setLinks)
        .catch(() => setLinks([]))
    }, 300)
    return () => clearTimeout(t)
  }, [note.id, note.title, notes])
  if (links.length === 0) return null
  return (
    <section className="backlinks" aria-label="Linked mentions">
      <h2 className="backlinks-title">
        Linked mentions <span className="backlinks-count">{links.length}</span>
      </h2>
      <ul>
        {links.map((l) => (
          <li key={l.id}>
            <a
              href="#"
              className="internal-link"
              onClick={(e) => {
                e.preventDefault()
                openNote(l.id, e.metaKey || e.ctrlKey ? { kind: 'newTab' } : { kind: 'current' })
              }}
            >
              {l.title}
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function NoteView({ tabId, view, active }: { tabId: string; view: View & { kind: 'note' }; active: boolean }) {
  const note = useNotes((s) => s.notes[view.noteId])
  const readable = useUi((s) => s.readableWidth)
  const status = useNotes((s) => s.status)
  const pressedOnEmptySpace = useRef(false)

  if (note === undefined) {
    return <div className="view-message">{status === 'loading' ? '' : 'This note no longer exists.'}</div>
  }

  const attach = async (files: FileList | null) => {
    if (files === null || files.length === 0) return
    const editor = editorRegistry.get(tabId)
    try {
      if (editor !== undefined) {
        await insertAttachments(editor, [...files], editor.state.selection.main.head)
        return
      }
      // Reading view: append links at the end of the note.
      const { docs, vaultId } = workspace()
      await docs.load(note.id)
      const uploaded = await uploadFiles(vaultId, [...files])
      const links = uploaded.map((u) => `![${u.name}](${encodeURI(u.relPath)})`).join('\n')
      const body = docs.peek(note.id) ?? ''
      docs.replace(note.id, `${body}${body.endsWith('\n') || body === '' ? '' : '\n'}${links}\n`)
    } catch (e) {
      ui.error(e)
    }
  }

  return (
    <div
      className={`view-content${readable ? ' is-readable' : ''}`}
      data-tab={tabId}
      onMouseDown={(e) => (pressedOnEmptySpace.current = e.target === e.currentTarget)}
      onClick={(e) => {
        // Clicking the empty space under a short note puts the cursor at its end. A drag that starts in the text
        // and ends out here also reports a click on this element; it must keep the selection it made.
        if (e.target === e.currentTarget && pressedOnEmptySpace.current && view.mode === 'edit') focusEditor(tabId, 'end')
      }}
    >
      <div className="note-sizer">
        {/* Keyed by note so a title edit never carries over to the next note opened in this tab. */}
        <InlineTitle key={note.id} note={note} tabId={tabId} />
        <TagBar note={note} />
        {view.mode === 'edit' ? <NoteEditor tabId={tabId} noteId={note.id} active={active} /> : <Reading noteId={note.id} />}
        <Backlinks note={note} />
        <input type="file" multiple hidden className="attach-input" onChange={(e) => void attach(e.target.files).then(() => (e.target.value = ''))} />
      </div>
    </div>
  )
}
