import { ArrowLeft, ArrowRight, BookOpen, CalendarDays, FilePlus2, MoreHorizontal, PencilLine, Plus, Search, X } from 'lucide-react'
import { Fragment, useMemo, useRef, useState } from 'react'
import { createNote, openDailyNote, openNote, toggleReading } from '../actions'
import { formatKeys } from '../platform'
import {
  activeTabOf,
  allNotes,
  layout,
  ui,
  useLayout,
  useNotes,
  type Edge,
  type Group,
  type LayoutNode,
  type Split,
  type Tab,
  type View,
} from '../state'
import { currentDrag, endDrag, startDrag } from './dnd'
import { HistoryView } from './HistoryView'
import { IconButton } from './IconButton'
import { NoteView, noteMenu } from './NoteView'

const useViewTitle = (view: View) =>
  useNotes((s) => {
    if (view.kind === 'empty') return 'New tab'
    const title = s.notes[view.noteId]?.title ?? 'Missing note'
    return view.kind === 'history' ? `History: ${title}` : title
  })

function TabHandle({ tab, group, index, active }: { tab: Tab; group: Group; index: number; active: boolean }) {
  const title = useViewTitle(tab.view)
  return (
    <div
      className={`tab${active ? ' is-active' : ''}`}
      role="tab"
      aria-selected={active}
      title={title}
      draggable
      data-index={index}
      onMouseDown={(e) => {
        if (e.button === 0) layout.activate(tab.id)
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault()
          layout.close(tab.id)
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        ui.openMenu(e, [
          { kind: 'item', label: 'Close', hint: formatKeys('Mod-w'), run: () => layout.close(tab.id) },
          { kind: 'item', label: 'Close others', disabled: group.tabs.length === 1, run: () => layout.closeOthers(tab.id) },
          { kind: 'separator' },
          { kind: 'item', label: 'Split right', run: () => layout.move(tab.id, { groupId: group.id, edge: 'right' }) },
          { kind: 'item', label: 'Split down', run: () => layout.move(tab.id, { groupId: group.id, edge: 'bottom' }) },
          { kind: 'item', label: 'Reopen closed tab', hint: formatKeys('Mod-Shift-t'), run: () => layout.reopenClosed() },
        ])
      }}
      onDragStart={(e) => startDrag(e, { kind: 'tab', tabId: tab.id }, title)}
      onDragEnd={endDrag}
    >
      <span className="tab-title">{title}</span>
      <button
        type="button"
        className="tab-close"
        aria-label={`Close ${title}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          layout.close(tab.id)
        }}
      >
        <X size={14} />
      </button>
    </div>
  )
}

function TabBar({ group, isActiveGroup }: { group: Group; isActiveGroup: boolean }) {
  const [dropIndex, setDropIndex] = useState<number | undefined>()
  const ref = useRef<HTMLDivElement>(null)

  const indexAt = (x: number) => {
    const tabs = [...(ref.current?.querySelectorAll<HTMLElement>('.tab') ?? [])]
    const i = tabs.findIndex((t) => {
      const r = t.getBoundingClientRect()
      return x < r.left + r.width / 2
    })
    return i === -1 ? tabs.length : i
  }

  return (
    <div
      ref={ref}
      className={`tab-bar${isActiveGroup ? ' is-active' : ''}`}
      role="tablist"
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) layout.open({ kind: 'empty' }, { kind: 'newTab', groupId: group.id, index: group.tabs.length })
      }}
      onDragOver={(e) => {
        const payload = currentDrag(e)
        if (payload === undefined || payload.kind === 'tag') return
        e.preventDefault()
        e.stopPropagation()
        setDropIndex(indexAt(e.clientX))
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropIndex(undefined)
      }}
      onDrop={(e) => {
        const payload = currentDrag(e)
        setDropIndex(undefined)
        if (payload === undefined) return
        e.preventDefault()
        e.stopPropagation()
        const index = indexAt(e.clientX)
        if (payload.kind === 'tab') layout.move(payload.tabId, { groupId: group.id, index })
        if (payload.kind === 'notes') payload.items.forEach((item, i) => openNote(item.noteId, { kind: 'newTab', groupId: group.id, index: index + i }))
        endDrag()
      }}
    >
      {group.tabs.map((t, i) => (
        <Fragment key={t.id}>
          {dropIndex === i && <span className="tab-drop-marker" aria-hidden />}
          <TabHandle tab={t} group={group} index={i} active={t.id === group.activeTabId} />
        </Fragment>
      ))}
      {dropIndex === group.tabs.length && <span className="tab-drop-marker" aria-hidden />}
      <IconButton label={`New tab (${formatKeys('Mod-t')})`} className="tab-new" onClick={() => layout.open({ kind: 'empty' }, { kind: 'newTab', groupId: group.id, index: group.tabs.length })}>
        <Plus size={16} />
      </IconButton>
    </div>
  )
}

const noTags: ReadonlyArray<string> = []

function ViewHeader({ tab }: { tab: Tab }) {
  const view = tab.view
  const title = useViewTitle(view)
  const tags = useNotes((s) => (view.kind === 'empty' ? noTags : (s.notes[view.noteId]?.tags ?? noTags)))
  return (
    <div className="view-header">
      <div className="view-header-nav">
        <IconButton label={`Navigate back (${formatKeys('Mod-Alt-ArrowLeft')})`} onClick={() => layout.back(tab.id)} className={tab.back.length === 0 ? 'is-disabled' : ''}>
          <ArrowLeft size={16} />
        </IconButton>
        <IconButton label={`Navigate forward (${formatKeys('Mod-Alt-ArrowRight')})`} onClick={() => layout.forward(tab.id)} className={tab.forward.length === 0 ? 'is-disabled' : ''}>
          <ArrowRight size={16} />
        </IconButton>
      </div>
      <div className="view-header-title">
        {tags.length > 0 && <span className="view-header-tags">{tags.join(', ')}</span>}
        {tags.length > 0 && <span className="view-header-sep">/</span>}
        <span>{title}</span>
      </div>
      <div className="view-header-actions">
        {view.kind === 'note' && (
          <IconButton
            label={view.mode === 'edit' ? `Reading view (${formatKeys('Mod-e')})` : `Edit (${formatKeys('Mod-e')})`}
            onClick={() => toggleReading(tab.id, view)}
          >
            {view.mode === 'edit' ? <BookOpen size={16} /> : <PencilLine size={16} />}
          </IconButton>
        )}
        {view.kind === 'history' && (
          <IconButton label="Back to note" onClick={() => layout.setView(tab.id, { kind: 'note', noteId: view.noteId, mode: 'edit' })}>
            <PencilLine size={16} />
          </IconButton>
        )}
        {view.kind === 'note' && (
          <IconButton label="More options" onClick={(e) => ui.openMenu(e, noteMenu(view.noteId, tab.id, view))}>
            <MoreHorizontal size={16} />
          </IconButton>
        )}
      </div>
    </div>
  )
}

function EmptyView({ groupId }: { groupId: string }) {
  const notes = useNotes((s) => s.notes)
  const recent = useMemo(() => allNotes(notes).sort((a, b) => b.modified - a.modified).slice(0, 8), [notes])
  return (
    <div className="empty-view">
      <div className="empty-view-inner">
        <h2>No note is open</h2>
        <div className="empty-actions">
          <button type="button" className="empty-action" onClick={() => void createNote()}>
            <FilePlus2 size={16} /> Create new note <kbd>{formatKeys('Mod-n')}</kbd>
          </button>
          <button type="button" className="empty-action" onClick={() => ui.openModal({ kind: 'switcher', purpose: 'open' })}>
            <Search size={16} /> Go to note <kbd>{formatKeys('Mod-o')}</kbd>
          </button>
          <button type="button" className="empty-action" onClick={() => void openDailyNote()}>
            <CalendarDays size={16} /> Open today's daily note <kbd>{formatKeys('Alt-d')}</kbd>
          </button>
        </div>
        {recent.length > 0 && (
          <>
            <h3>Recently edited</h3>
            <ul className="recent-list">
              {recent.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={(e) => openNote(n.id, e.metaKey || e.ctrlKey ? { kind: 'newTab', groupId } : { kind: 'current' })}>
                    <span>{n.title}</span>
                    <span className="recent-tags">{n.tags.join(', ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}

const edgeAt = (e: React.DragEvent, rect: DOMRect): Edge | 'center' => {
  const x = (e.clientX - rect.left) / rect.width
  const y = (e.clientY - rect.top) / rect.height
  const distances: [Edge | 'center', number][] = [
    ['left', x],
    ['right', 1 - x],
    ['top', y],
    ['bottom', 1 - y],
  ]
  const [edge, d] = distances.sort((a, b) => a[1] - b[1])[0] ?? ['center', 1]
  return d < 0.22 ? edge : 'center'
}

function GroupView({ group }: { group: Group }) {
  const activeGroupId = useLayout((s) => s.activeGroupId)
  const tab = activeTabOf(group)
  const [zone, setZone] = useState<Edge | 'center' | undefined>()
  const isActive = activeGroupId === group.id

  /**
   * Tabs can be dropped anywhere to move or split. Notes dropped near an edge open in a split;
   * dropped in the middle they fall through to the editor, which inserts a link.
   */
  const zoneFor = (e: React.DragEvent) => {
    const payload = currentDrag(e)
    if (payload === undefined || payload.kind === 'tag') return undefined
    const edge = edgeAt(e, e.currentTarget.getBoundingClientRect())
    if (payload.kind === 'notes' && edge === 'center') return undefined
    return edge
  }

  return (
    <div className={`workspace-group${isActive ? ' is-active' : ''}`} onMouseDownCapture={() => !isActive && layout.activateGroup(group.id)}>
      <TabBar group={group} isActiveGroup={isActive} />
      {tab !== undefined && <ViewHeader tab={tab} />}
      <div
        className="group-content"
        onDragOverCapture={(e) => {
          const z = zoneFor(e)
          setZone(z)
          if (z === undefined) return
          e.preventDefault()
          e.stopPropagation()
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setZone(undefined)
        }}
        onDropCapture={(e) => {
          const z = zoneFor(e)
          const payload = currentDrag(e)
          setZone(undefined)
          if (z === undefined || payload === undefined) return
          e.preventDefault()
          e.stopPropagation()
          if (payload.kind === 'tab') {
            if (z === 'center') layout.move(payload.tabId, { groupId: group.id, index: group.tabs.length })
            else layout.move(payload.tabId, { groupId: group.id, edge: z })
          }
          if (payload.kind === 'notes' && z !== 'center') {
            const [first, ...rest] = payload.items
            if (first !== undefined) openNote(first.noteId, { kind: 'split', groupId: group.id, edge: z })
            rest.forEach((item) => openNote(item.noteId, { kind: 'newTab' }))
          }
          endDrag()
        }}
      >
        {tab?.view.kind === 'note' && <NoteView key={tab.id} tabId={tab.id} view={tab.view} active={isActive} />}
        {tab?.view.kind === 'history' && (
          <div className="view-content history-content" key={tab.id}>
            <HistoryView noteId={tab.view.noteId} />
          </div>
        )}
        {tab?.view.kind === 'empty' && <EmptyView groupId={group.id} />}
        {zone !== undefined && <div className={`drop-zone drop-${zone}`} aria-hidden />}
      </div>
    </div>
  )
}

function SplitView({ split }: { split: Split }) {
  const ref = useRef<HTMLDivElement>(null)
  const total = split.sizes.reduce((a, b) => a + b, 0)

  const startResize = (index: number, e: React.PointerEvent) => {
    e.preventDefault()
    const container = ref.current
    if (container === null) return
    const rect = container.getBoundingClientRect()
    const length = split.dir === 'row' ? rect.width : rect.height
    const startPos = split.dir === 'row' ? e.clientX : e.clientY
    const startSizes = [...split.sizes]
    const pair = (startSizes[index] ?? 1) + (startSizes[index + 1] ?? 1)
    const move = (ev: PointerEvent) => {
      const delta = (((split.dir === 'row' ? ev.clientX : ev.clientY) - startPos) / length) * total
      const min = total * 0.08
      const a = Math.max(min, Math.min(pair - min, (startSizes[index] ?? 1) + delta))
      const sizes = [...startSizes]
      sizes[index] = a
      sizes[index + 1] = pair - a
      layout.resize(split.id, sizes)
    }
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
    <div ref={ref} className={`workspace-split mod-${split.dir}`}>
      {split.children.map((child, i) => (
        <Fragment key={child.id}>
          {i > 0 && <div className={`split-resizer mod-${split.dir}`} role="separator" onPointerDown={(e) => startResize(i - 1, e)} />}
          <div className="split-child" style={{ flexGrow: split.sizes[i] ?? 1 }}>
            <NodeView node={child} />
          </div>
        </Fragment>
      ))}
    </div>
  )
}

function NodeView({ node }: { node: LayoutNode }) {
  return node.kind === 'group' ? <GroupView group={node} /> : <SplitView split={node} />
}

export function Workspace() {
  const root = useLayout((s) => s.root)
  return (
    <main className="workspace">
      <NodeView node={root} />
    </main>
  )
}


