import { ArchiveRestore, Files, Search, Settings, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { openNote, purgeNotes, restoreFromTrash } from '../actions'
import { appBase, trpc, type RouterOutputs } from '../api'
import { formatKeys } from '../platform'
import { sidebar, ui, useNotes, useSidebar, workspace, type Panel } from '../state'
import { FileTree } from './FileTree'
import { IconButton } from './IconButton'

type SearchResult = RouterOutputs['notes']['search'][number]

function Highlighted({ text, ranges }: { text: string; ranges: ReadonlyArray<readonly [number, number]> }) {
  const parts: React.ReactNode[] = []
  let at = 0
  for (const [from, to] of ranges) {
    if (from < at) continue
    parts.push(text.slice(at, from), <mark key={from}>{text.slice(from, to)}</mark>)
    at = to
  }
  parts.push(text.slice(at))
  return <>{parts}</>
}

function SearchPanel() {
  const query = useSidebar((s) => s.searchQuery)
  const notes = useNotes((s) => s.notes)
  const [results, setResults] = useState<ReadonlyArray<SearchResult> | undefined>()
  const [cursor, setCursor] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (query.trim() === '') return setResults(undefined)
    const t = setTimeout(() => {
      void trpc.notes.search.query({ vaultId: workspace().vaultId, query }).then((r) => {
        setResults(r)
        setCursor(0)
      })
    }, 120)
    return () => clearTimeout(t)
  }, [query, notes])

  useEffect(() => input.current?.focus(), [])

  const open = (r: SearchResult, newTab: boolean) => openNote(r.note.id, newTab ? { kind: 'newTab' } : { kind: 'current' })

  return (
    <div className="search-panel">
      <div className="search-box">
        <Search size={14} className="search-icon" aria-hidden />
        <input
          ref={input}
          className="search-input"
          value={query}
          placeholder="Search…"
          aria-label="Search notes"
          onChange={(e) => sidebar.set({ searchQuery: e.target.value })}
          onKeyDown={(e) => {
            const list = results ?? []
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setCursor((c) => Math.min(c + 1, list.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setCursor((c) => Math.max(c - 1, 0))
            } else if (e.key === 'Enter') {
              const r = list[cursor]
              if (r !== undefined) open(r, e.metaKey || e.ctrlKey)
            } else if (e.key === 'Escape') {
              sidebar.set({ searchQuery: '' })
            }
          }}
        />
      </div>
      <p className="search-hint">
        Every word must match. Use <code>"exact phrase"</code> and <code>tag:name</code>.
      </p>
      {results !== undefined && <div className="search-count">{results.length === 0 ? 'No matches' : `${results.length} ${results.length === 1 ? 'result' : 'results'}`}</div>}
      <div className="search-results">
        {results?.map((r, i) => (
          <button
            type="button"
            key={r.note.id}
            className={`search-result${i === cursor ? ' is-selected' : ''}`}
            onClick={(e) => open(r, e.metaKey || e.ctrlKey)}
            onAuxClick={(e) => e.button === 1 && open(r, true)}
          >
            <span className="search-result-title">{r.note.title}</span>
            {r.note.tags.length > 0 && <span className="search-result-tags">{r.note.tags.join(', ')}</span>}
            {r.snippet !== '' && (
              <span className="search-result-snippet">
                <Highlighted text={r.snippet} ranges={r.ranges} />
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}

const ago = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const relative = (ts: number) => {
  const minutes = Math.round((ts - Date.now()) / 60000)
  if (Math.abs(minutes) < 60) return ago.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return ago.format(hours, 'hour')
  return ago.format(Math.round(hours / 24), 'day')
}

function TrashPanel() {
  const version = useNotes((s) => s.trashVersion)
  const [items, setItems] = useState<RouterOutputs['trash']['list'] | undefined>()
  useEffect(() => {
    void trpc.trash.list.query({ vaultId: workspace().vaultId }).then(setItems)
  }, [version])

  return (
    <div className="trash-panel">
      <div className="panel-title-row">
        <h2 className="panel-title">Trash</h2>
        {items !== undefined && items.length > 0 && (
          <button type="button" className="button mod-small mod-warning" onClick={() => purgeNotes(items.map((i) => i.noteId), `${items.length} trashed ${items.length === 1 ? 'note' : 'notes'}`)}>
            Empty trash
          </button>
        )}
      </div>
      {items?.length === 0 && <p className="panel-empty">Trash is empty. Notes you delete land here until you empty it.</p>}
      <ul className="trash-list">
        {items?.map((t) => (
          <li
            key={t.noteId}
            className="trash-item"
            onContextMenu={(e) => {
              e.preventDefault()
              ui.openMenu(e, [
                { kind: 'item', label: 'Restore', run: () => void restoreFromTrash(t.noteId) },
                { kind: 'item', label: 'Delete permanently', danger: true, run: () => purgeNotes([t.noteId], `“${t.title}”`) },
              ])
            }}
          >
            <div className="trash-text">
              <span className="trash-title">{t.title}</span>
              <span className="trash-meta">
                {relative(t.trashedAt)}
                {t.tags.length > 0 ? ` · ${t.tags.join(', ')}` : ''}
              </span>
            </div>
            <IconButton label="Restore" onClick={() => void restoreFromTrash(t.noteId)}>
              <ArchiveRestore size={16} />
            </IconButton>
          </li>
        ))}
      </ul>
    </div>
  )
}

const panels: ReadonlyArray<{ id: Panel; label: string; icon: React.ReactNode }> = [
  { id: 'files', label: `Files (${formatKeys('Mod-Shift-1')})`, icon: <Files size={18} /> },
  { id: 'search', label: `Search (${formatKeys('Mod-Shift-f')})`, icon: <Search size={18} /> },
  { id: 'trash', label: 'Trash', icon: <Trash2 size={18} /> },
]

export function Sidebar({ vaultName }: { vaultName: string }) {
  const panel = useSidebar((s) => s.panel)
  const width = useSidebar((s) => s.width)

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = width
    const move = (ev: PointerEvent) => sidebar.set({ width: Math.max(180, Math.min(600, startWidth + ev.clientX - startX)) })
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('is-resizing')
    }
    document.body.classList.add('is-resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <aside className="sidebar" style={{ width }}>
      <div className="sidebar-tabs" role="tablist">
        {panels.map((p) => (
          <IconButton key={p.id} label={p.label} active={panel === p.id} onClick={() => sidebar.set({ panel: p.id })}>
            {p.icon}
          </IconButton>
        ))}
      </div>
      <div className="sidebar-content">
        {panel === 'files' && <FileTree />}
        {panel === 'search' && <SearchPanel />}
        {panel === 'trash' && <TrashPanel />}
      </div>
      <div className="sidebar-footer">
        <button type="button" className="vault-switcher" title="Manage vaults" onClick={() => window.open(`${appBase}?vaults`, '_self')}>
          <span className="vault-name">{vaultName}</span>
        </button>
        <IconButton label={`Settings (${formatKeys('Mod-,')})`} onClick={() => ui.openModal({ kind: 'settings' })}>
          <Settings size={16} />
        </IconButton>
      </div>
      <div className="sidebar-resizer" role="separator" aria-orientation="vertical" onPointerDown={startResize} />
    </aside>
  )
}
