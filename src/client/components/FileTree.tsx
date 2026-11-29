import { ArrowUpDown, ChevronRight, ChevronsDownUp, FilePlus2, FolderPlus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addEmptyTag,
  copyNotes,
  createNote,
  deleteNotes,
  duplicateNotes,
  exportPdf,
  importFiles,
  openHistory,
  openInNewWindow,
  openNote,
  pasteNotes,
  removeTag,
  renameNote,
  renameTag,
  retagNotes,
} from '../actions'
import { formatKeys, modKey } from '../platform'
import { allNotes, sidebar, ui, useLayout, useNotes, useSidebar, activeTabOf, findGroup, type MenuItem } from '../state'
import { flattenTree, itemKey, notesInPath, pathKey, type TreeItem, type TreeRow } from '../tree'
import type { NoteId, SortMode } from '../../shared'
import { currentDrag, endDrag, hasFiles, isCopyDrag, startDrag } from './dnd'
import { IconButton } from './IconButton'

const sortOptions: ReadonlyArray<{ mode: SortMode; direction: 'asc' | 'desc'; label: string }> = [
  { mode: 'modified', direction: 'desc', label: 'Modified time (new to old)' },
  { mode: 'modified', direction: 'asc', label: 'Modified time (old to new)' },
  { mode: 'created', direction: 'desc', label: 'Created time (new to old)' },
  { mode: 'created', direction: 'asc', label: 'Created time (old to new)' },
  { mode: 'name', direction: 'asc', label: 'Name (A to Z)' },
  { mode: 'name', direction: 'desc', label: 'Name (Z to A)' },
]

const quote = (s: string) => `“${s}”`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const noteIdsOf = (items: ReadonlyArray<TreeItem>) => [
  ...new Set(items.flatMap((i) => (i.kind === 'note' ? [i.noteId] : []))),
]

/** Drops notes or a tag onto `targetPath`. Moving removes the tag the item was dragged out of. */
const dropOnto = (e: React.DragEvent, targetPath: ReadonlyArray<string>) => {
  const payload = currentDrag(e)
  const copy = isCopyDrag(e)
  if (payload === undefined && hasFiles(e)) {
    void importFiles([...e.dataTransfer.files], targetPath)
    return
  }
  if (payload === undefined || payload.kind === 'tab') return
  const where = targetPath.length === 0 ? 'the top level' : quote(targetPath.join(' › '))

  if (payload.kind === 'notes') {
    const groups = new Map<string, NoteId[]>()
    for (const item of payload.items) {
      const from = item.path.at(-1)
      const remove = !copy && from !== undefined && !targetPath.includes(from) ? from : ''
      groups.set(remove, [...(groups.get(remove) ?? []), item.noteId])
    }
    for (const [remove, ids] of groups) {
      const verb = remove === '' ? (targetPath.length === 0 ? '' : 'Added to') : 'Moved to'
      if (verb === '') continue
      void retagNotes(ids, targetPath, remove === '' ? [] : [remove], `${verb} ${where}: ${plural(ids.length, 'note')}`)
    }
    return
  }

  const tag = payload.path.at(-1)
  if (tag === undefined || targetPath.includes(tag)) return
  const ids = notesInPath(allNotes(useNotes.getState().notes), payload.path).map((n) => n.id)
  const parentTag = payload.path.at(-2)
  const remove = !copy && parentTag !== undefined && !targetPath.includes(parentTag) ? [parentTag] : []
  if (ids.length === 0 || (targetPath.length === 0 && remove.length === 0)) return
  void retagNotes(ids, targetPath, remove, `${remove.length > 0 ? 'Moved' : 'Added'} ${quote(tag)} to ${where}: ${plural(ids.length, 'note')}`)
}

export function FileTree() {
  const notesRecord = useNotes((s) => s.notes)
  const emptyTags = useNotes((s) => s.emptyTags)
  const expanded = useSidebar((s) => s.expanded)
  const sort = useSidebar((s) => s.sort)
  const selection = useSidebar((s) => s.selection)
  const renaming = useSidebar((s) => s.renaming)
  const clipboard = useSidebar((s) => s.clipboard)
  const activeNoteId = useLayout((s) => {
    const g = findGroup(s.root, s.activeGroupId)
    const tab = g === undefined ? undefined : activeTabOf(g)
    return tab !== undefined && tab.view.kind !== 'empty' ? tab.view.noteId : undefined
  })
  const [creatingTag, setCreatingTag] = useState<ReadonlyArray<string> | undefined>()
  const [dropKey, setDropKey] = useState<string | undefined>()
  const treeRef = useRef<HTMLDivElement>(null)
  const typeahead = useRef({ text: '', at: 0 })

  const notes = useMemo(() => allNotes(notesRecord), [notesRecord])
  const rows = useMemo(() => flattenTree(notes, emptyTags, expanded, sort), [notes, emptyTags, expanded, sort])
  const selectedKeys = useMemo(() => new Set(selection.map(itemKey)), [selection])
  const cursor = selection.at(-1)
  const cursorIndex = cursor === undefined ? -1 : rows.findIndex((r) => itemKey(r.item) === itemKey(cursor))

  useEffect(() => {
    if (cursor === undefined) return
    treeRef.current?.querySelector(`[data-key="${CSS.escape(itemKey(cursor))}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [cursor])

  const focusTree = () => treeRef.current?.focus()

  const selectRow = (row: TreeRow, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, open: boolean) => {
    if (e.shiftKey && sidebar.get().anchor !== undefined) {
      const anchor = sidebar.get().anchor
      const a = rows.findIndex((r) => anchor !== undefined && itemKey(r.item) === itemKey(anchor))
      const b = rows.indexOf(row)
      const [lo, hi] = a < b ? [a, b] : [b, a]
      const range = rows.slice(Math.max(0, lo), hi + 1).map((r) => r.item)
      // Keep the clicked row last so it acts as the keyboard cursor.
      sidebar.select([...range.filter((i) => itemKey(i) !== itemKey(row.item)), row.item], anchor)
      return
    }
    if (modKey(e)) {
      const key = itemKey(row.item)
      const has = selectedKeys.has(key)
      sidebar.select(has ? selection.filter((i) => itemKey(i) !== key) : [...selection, row.item], row.item)
      return
    }
    sidebar.select([row.item])
    if (open && row.kind === 'note') openNote(row.note.id)
  }

  const onRowClick = (row: TreeRow, e: React.MouseEvent) => {
    focusTree()
    const plain = !e.shiftKey && !modKey(e)
    selectRow(row, e, true)
    if (plain && row.kind === 'tag') sidebar.toggleExpanded(pathKey(row.item.path))
  }

  const tagsFor = (items: ReadonlyArray<TreeItem>) => items.flatMap((i) => (i.kind === 'tag' ? [i] : []))

  const menuFor = (row: TreeRow | undefined, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    let items = selection
    if (row !== undefined && !selectedKeys.has(itemKey(row.item))) {
      sidebar.select([row.item])
      items = [row.item]
    }
    if (row === undefined) {
      sidebar.select([])
      items = []
    }
    const ids = noteIdsOf(items)
    const tags = tagsFor(items)
    const menu: MenuItem[] = []
    const sep = { kind: 'separator' } as const

    if (ids.length > 0 && row?.kind === 'note') {
      const first = ids[0]
      if (first === undefined) return
      const sourcePath = row.item.path
      const lastTag = sourcePath.at(-1)
      menu.push(
        { kind: 'item', label: 'Open in new tab', run: () => ids.forEach((id) => openNote(id, { kind: 'newTab' })) },
        { kind: 'item', label: 'Open to the right', run: () => openNote(first, { kind: 'split', edge: 'right' }) },
        { kind: 'item', label: 'Open in new window', run: () => ids.forEach(openInNewWindow) },
        sep,
        { kind: 'item', label: 'Rename', hint: 'Enter', disabled: ids.length > 1, run: () => sidebar.set({ renaming: itemKey(row.item) }) },
        { kind: 'item', label: 'Add tag…', run: () => ui.openModal({ kind: 'tagPicker', title: `Add tag to ${plural(ids.length, 'note')}`, onPick: (t) => void retagNotes(ids, [t], [], `Added ${quote(t)} to ${plural(ids.length, 'note')}`) }) },
        ...(lastTag !== undefined
          ? [{ kind: 'item', label: `Remove from ${quote(lastTag)}`, run: () => void retagNotes(ids, [], [lastTag], `Removed ${quote(lastTag)} from ${plural(ids.length, 'note')}`) } as const]
          : []),
        { kind: 'item', label: 'Make a copy', run: () => void duplicateNotes(ids) },
        { kind: 'item', label: 'Copy', hint: formatKeys('Mod-c'), run: () => copyNotes(ids) },
        sep,
        { kind: 'item', label: 'Version history', disabled: ids.length > 1, run: () => openHistory(first) },
        { kind: 'item', label: 'Export to PDF', disabled: ids.length > 1, run: () => void exportPdf(first) },
        sep,
        { kind: 'item', label: 'Delete', hint: 'Del', danger: true, run: () => void deleteNotes(ids) },
      )
    } else if (row?.kind === 'tag') {
      const path = row.item.path
      const tag = path.at(-1) ?? ''
      const inside = notesInPath(notes, path).length
      menu.push(
        { kind: 'item', label: 'New note', run: () => void createNote({ tags: path }) },
        { kind: 'item', label: 'New tag inside', run: () => startNewTag(path) },
        ...(clipboard.length > 0 ? [{ kind: 'item', label: 'Paste', hint: formatKeys('Mod-v'), run: () => void pasteNotes() } as const] : []),
        sep,
        { kind: 'item', label: 'Rename tag', hint: 'Enter', disabled: tags.length > 1, run: () => sidebar.set({ renaming: itemKey(row.item) }) },
        ...(path.length > 1
          ? [{ kind: 'item', label: `Remove ${quote(tag)} from notes here`, run: () => removeTag(tag, path.slice(0, -1), inside) } as const]
          : []),
        { kind: 'item', label: `Remove tag ${quote(tag)} everywhere`, danger: true, run: () => removeTag(tag, [], notes.filter((n) => n.tags.includes(tag)).length) },
      )
    } else {
      menu.push(
        { kind: 'item', label: 'New note', run: () => void createNote({ tags: [] }) },
        { kind: 'item', label: 'New tag', run: () => startNewTag([]) },
        ...(clipboard.length > 0 ? [{ kind: 'item', label: 'Paste', hint: formatKeys('Mod-v'), run: () => void pasteNotes() } as const] : []),
      )
    }
    ui.openMenu(e, menu)
  }

  const startNewTag = (parent: ReadonlyArray<string>) => {
    if (parent.length > 0) sidebar.toggleExpanded(pathKey(parent), true)
    setCreatingTag(parent)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (renaming !== undefined || e.target !== treeRef.current) return
    const mod = modKey(e)
    const move = (index: number) => {
      const row = rows[Math.max(0, Math.min(rows.length - 1, index))]
      if (row === undefined) return
      e.preventDefault()
      selectRow(row, { shiftKey: e.shiftKey, metaKey: false, ctrlKey: false }, !e.shiftKey)
    }
    const current = rows[cursorIndex]
    switch (true) {
      case e.key === 'ArrowDown' && !mod:
        return move(cursorIndex + 1)
      case e.key === 'ArrowUp' && !mod:
        return move(cursorIndex < 0 ? rows.length - 1 : cursorIndex - 1)
      case e.key === 'Home':
        return move(0)
      case e.key === 'End':
        return move(rows.length - 1)
      case e.key === 'ArrowRight': {
        e.preventDefault()
        if (current?.kind === 'tag' && !current.expanded) sidebar.toggleExpanded(pathKey(current.item.path), true)
        else if (current?.kind === 'tag') move(cursorIndex + 1)
        return
      }
      case e.key === 'ArrowLeft': {
        e.preventDefault()
        if (current?.kind === 'tag' && current.expanded) return sidebar.toggleExpanded(pathKey(current.item.path), false)
        const parentPath = current?.kind === 'tag' ? current.item.path.slice(0, -1) : current?.item.path
        if (parentPath === undefined || parentPath.length === 0) return
        const parent = rows.findIndex((r) => r.kind === 'tag' && pathKey(r.item.path) === pathKey(parentPath))
        return move(parent)
      }
      case (e.key === 'Enter' && !mod) || e.key === 'F2': {
        e.preventDefault()
        if (selection.length === 1 && current !== undefined) sidebar.set({ renaming: itemKey(current.item) })
        return
      }
      case e.key === 'Enter' || (mod && e.key === 'ArrowDown'): {
        e.preventDefault()
        if (current?.kind === 'note') {
          openNote(current.note.id)
          requestAnimationFrame(() => document.querySelector<HTMLElement>('.workspace-group.is-active .cm-content')?.focus())
        }
        return
      }
      case e.key === 'Delete' || (mod && e.key === 'Backspace'): {
        e.preventDefault()
        const ids = noteIdsOf(selection)
        if (ids.length > 0) return void deleteNotes(ids)
        const tagItem = tagsFor(selection)[0]
        const tag = tagItem?.path.at(-1)
        if (tagItem !== undefined && tag !== undefined) {
          const scope = tagItem.path.slice(0, -1)
          removeTag(tag, scope, notesInPath(notes, tagItem.path).length)
        }
        return
      }
      case mod && e.code === 'KeyC': {
        const ids = noteIdsOf(selection)
        if (ids.length > 0) {
          e.preventDefault()
          copyNotes(ids)
        }
        return
      }
      case mod && e.code === 'KeyV': {
        e.preventDefault()
        return void pasteNotes()
      }
      case mod && e.code === 'KeyA': {
        e.preventDefault()
        return sidebar.select(rows.filter((r) => r.kind === 'note').map((r) => r.item))
      }
      case e.key === 'Escape':
        return sidebar.select([])
      case e.key.length === 1 && !mod && !e.altKey: {
        // Type-to-select, as in Finder.
        const now = Date.now()
        const t = typeahead.current
        t.text = now - t.at > 800 ? e.key.toLowerCase() : t.text + e.key.toLowerCase()
        t.at = now
        const label = (r: TreeRow) => (r.kind === 'tag' ? r.node.name : r.note.title).toLowerCase()
        const start = t.text.length === 1 ? cursorIndex + 1 : Math.max(0, cursorIndex)
        const ordered = [...rows.slice(start), ...rows.slice(0, start)]
        const hit = ordered.find((r) => label(r).startsWith(t.text))
        if (hit !== undefined) move(rows.indexOf(hit))
        return
      }
    }
  }

  const dragItems = (row: TreeRow) => (selectedKeys.has(itemKey(row.item)) ? selection : [row.item])

  const onDragStart = (row: TreeRow, e: React.DragEvent) => {
    if (row.kind === 'tag') {
      startDrag(e, { kind: 'tag', path: row.item.path }, row.node.name)
      return
    }
    const items = dragItems(row).flatMap((i) => (i.kind === 'note' ? [{ noteId: i.noteId, path: i.path }] : []))
    const titles = items.map((i) => notesRecord[i.noteId]?.title).filter((t) => t !== undefined)
    startDrag(e, { kind: 'notes', items }, titles.map((t) => `[[${t}]]`).join('\n'))
  }

  const acceptsDrop = (e: React.DragEvent) => {
    const payload = currentDrag(e)
    return hasFiles(e) || (payload !== undefined && payload.kind !== 'tab')
  }

  const rowDragOver = (row: TreeRow, e: React.DragEvent) => {
    if (!acceptsDrop(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = isCopyDrag(e) || hasFiles(e) ? 'copy' : 'move'
    const key = row.kind === 'tag' ? itemKey(row.item) : `t:${pathKey(row.item.path)}`
    setDropKey(key)
  }

  const rowDrop = (row: TreeRow, e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDropKey(undefined)
    dropOnto(e, row.item.path)
    endDrag()
  }

  const inDropZone = (row: TreeRow) => {
    if (dropKey === undefined) return false
    if (row.kind === 'tag' && itemKey(row.item) === dropKey) return true
    // Children of the target tag are highlighted with it, like a folder.
    const target = dropKey.slice(2)
    const parent = pathKey(row.kind === 'tag' ? row.item.path.slice(0, -1) : row.item.path)
    return target !== '' && (parent === target || parent.startsWith(`${target}/`))
  }

  const sortMenu = (e: React.MouseEvent) =>
    ui.openMenu(
      e,
      sortOptions.map((o) => ({
        kind: 'item',
        label: o.label,
        ...(o.mode === sort.mode && o.direction === sort.direction ? { hint: '✓' } : {}),
        run: () => sidebar.set({ sort: { mode: o.mode, direction: o.direction } }),
      })),
    )

  const selectedTagPath = (() => {
    const tagRow = tagsFor(selection).at(-1)
    return tagRow?.path ?? (selection.at(-1)?.path ?? [])
  })()

  const renderRow = (row: TreeRow) => {
    const key = itemKey(row.item)
    const isRenaming = renaming === key
    const classes = [
      'tree-item',
      row.kind === 'tag' ? 'is-tag' : 'is-note',
      selectedKeys.has(key) ? 'is-selected' : '',
      row.kind === 'note' && row.note.id === activeNoteId ? 'is-active' : '',
      cursor !== undefined && key === itemKey(cursor) ? 'is-cursor' : '',
      inDropZone(row) ? 'is-drop-target' : '',
      row.kind === 'tag' && row.node.placeholder ? 'is-placeholder' : '',
      row.kind === 'note' && clipboard.includes(row.note.id) ? 'is-copied' : '',
    ].filter(Boolean).join(' ')
    return (
      <div key={key}>
        <div
          className={classes}
          data-key={key}
          role="treeitem"
          aria-selected={selectedKeys.has(key)}
          aria-expanded={row.kind === 'tag' ? row.expanded : undefined}
          style={{ paddingInlineStart: 8 + row.depth * 17 }}
          draggable={!isRenaming}
          onClick={(e) => onRowClick(row, e)}
          onAuxClick={(e) => {
            if (e.button === 1 && row.kind === 'note') {
              e.preventDefault()
              openNote(row.note.id, { kind: 'newTab', background: true })
            }
          }}
          onContextMenu={(e) => menuFor(row, e)}
          onDragStart={(e) => onDragStart(row, e)}
          onDragEnd={() => {
            endDrag()
            setDropKey(undefined)
          }}
          onDragOver={(e) => rowDragOver(row, e)}
          onDrop={(e) => rowDrop(row, e)}
        >
          {row.depth > 0 && <span className="tree-guides" style={{ width: row.depth * 17 }} aria-hidden />}
          {row.kind === 'tag' ? (
            <span className={`tree-chevron${row.expanded ? ' is-open' : ''}`} aria-hidden>
              <ChevronRight size={14} strokeWidth={2} />
            </span>
          ) : null}
          {isRenaming ? (
            <RenameInput
              initial={row.kind === 'tag' ? row.node.name : row.note.title}
              onDone={async (value) => {
                const ok = value === undefined ? true : row.kind === 'tag' ? await renameTag(row.node.name, value) : await renameNote(row.note.id, value)
                if (ok) {
                  sidebar.set({ renaming: undefined })
                  focusTree()
                }
              }}
            />
          ) : (
            <span className="tree-label">{row.kind === 'tag' ? row.node.name : row.note.title}</span>
          )}
          {row.kind === 'tag' && !isRenaming && <span className="tree-count">{row.node.count > 0 ? row.node.count : ''}</span>}
        </div>
        {creatingTag !== undefined && row.kind === 'tag' && pathKey(row.item.path) === pathKey(creatingTag) && (
          <NewTagRow depth={row.depth + 1} parent={creatingTag} onDone={() => setCreatingTag(undefined)} />
        )}
      </div>
    )
  }

  return (
    <div className="nav-files">
      <div className="nav-header">
        <IconButton label={`New note${selectedTagPath.length > 0 ? ` in ${selectedTagPath.join(' › ')}` : ''} (${formatKeys('Mod-n')})`} onClick={() => void createNote()}>
          <FilePlus2 size={18} />
        </IconButton>
        <IconButton label="New tag" onClick={() => startNewTag(tagsFor(selection).at(-1)?.path ?? [])}>
          <FolderPlus size={18} />
        </IconButton>
        <IconButton label="Change sort order" onClick={sortMenu}>
          <ArrowUpDown size={18} />
        </IconButton>
        <IconButton label="Collapse all" onClick={() => sidebar.collapseAll()}>
          <ChevronsDownUp size={18} />
        </IconButton>
      </div>
      <div
        ref={treeRef}
        className={`file-tree${dropKey === 't:' ? ' is-drop-root' : ''}`}
        role="tree"
        aria-multiselectable
        tabIndex={0}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => menuFor(undefined, e)}
        onClick={(e) => {
          if (e.target === e.currentTarget) sidebar.select([])
        }}
        onDragOver={(e) => {
          if (!acceptsDrop(e)) return
          e.preventDefault()
          setDropKey('t:')
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropKey(undefined)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDropKey(undefined)
          dropOnto(e, [])
          endDrag()
        }}
      >
        {creatingTag !== undefined && creatingTag.length === 0 && <NewTagRow depth={0} parent={[]} onDone={() => setCreatingTag(undefined)} />}
        {rows.map(renderRow)}
        {rows.length === 0 && creatingTag === undefined && (
          <div className="tree-empty">
            <p>No notes yet.</p>
            <p>
              Press <kbd>{formatKeys('Mod-n')}</kbd> to write one, or drop markdown files here to import them.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (value: string | undefined) => void | Promise<void> }) {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const finish = (value: string | undefined) => {
    if (done.current) return
    done.current = true
    void Promise.resolve(onDone(value)).then(() => {
      done.current = false
    })
  }
  return (
    <input
      ref={ref}
      className="tree-rename"
      defaultValue={initial}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish(undefined)
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  )
}

function NewTagRow({ depth, parent, onDone }: { depth: number; parent: ReadonlyArray<string>; onDone: () => void }) {
  return (
    <div className="tree-item is-tag" style={{ paddingInlineStart: 8 + depth * 17 }}>
      <span className="tree-chevron" aria-hidden>
        <ChevronRight size={14} strokeWidth={2} />
      </span>
      <RenameInput
        initial=""
        onDone={async (value) => {
          const name = value?.trim() ?? ''
          if (name !== '') await addEmptyTag(name, parent)
          onDone()
        }}
      />
    </div>
  )
}
