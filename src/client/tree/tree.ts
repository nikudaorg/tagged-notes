import type { NoteId, NoteMeta, SortMode } from '../../shared'

/**
 * The tag tree. A tag path is a list of tags; the notes "inside" a path are the notes that
 * carry every tag in it. The children of a path are the other tags those notes carry, so
 * selecting a tag shows, like sub-folders, every tag it shares notes with.
 */
export type TreeItem =
  | { readonly kind: 'tag'; readonly path: ReadonlyArray<string> }
  | { readonly kind: 'note'; readonly path: ReadonlyArray<string>; readonly noteId: NoteId }

export type TagNode = {
  readonly name: string
  readonly count: number
  readonly modified: number
  readonly created: number
  readonly placeholder: boolean
}

export type TreeRow =
  | { readonly kind: 'tag'; readonly item: TreeItem & { kind: 'tag' }; readonly depth: number; readonly node: TagNode; readonly expanded: boolean }
  | { readonly kind: 'note'; readonly item: TreeItem & { kind: 'note' }; readonly depth: number; readonly note: NoteMeta }

export type SortSpec = { readonly mode: SortMode; readonly direction: 'asc' | 'desc' }

export const pathKey = (path: ReadonlyArray<string>) => path.map((p) => encodeURIComponent(p)).join('/')
export const itemKey = (item: TreeItem) =>
  item.kind === 'tag' ? `t:${pathKey(item.path)}` : `n:${pathKey(item.path)}:${item.noteId}`
export const sameItem = (a: TreeItem, b: TreeItem) => itemKey(a) === itemKey(b)

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export const notesInPath = (notes: ReadonlyArray<NoteMeta>, path: ReadonlyArray<string>) =>
  path.length === 0 ? notes : notes.filter((n) => path.every((t) => n.tags.includes(t)))

const compare = (sort: SortSpec) => {
  const sign = sort.direction === 'asc' ? 1 : -1
  return (a: { name: string; modified: number; created: number }, b: { name: string; modified: number; created: number }) => {
    if (sort.mode === 'name') return sign * collator.compare(a.name, b.name)
    const d = sort.mode === 'modified' ? a.modified - b.modified : a.created - b.created
    return d !== 0 ? sign * d : collator.compare(a.name, b.name)
  }
}

/** Name sorting reads naturally ascending; date sorting reads newest first. `direction` flips either. */
export const childrenAt = (
  notes: ReadonlyArray<NoteMeta>,
  emptyTags: ReadonlyArray<{ name: string; parent: ReadonlyArray<string> }>,
  path: ReadonlyArray<string>,
  sort: SortSpec,
) => {
  const inPath = notesInPath(notes, path)
  const tags = new Map<string, { name: string; count: number; modified: number; created: number; placeholder: boolean }>()
  for (const n of inPath) {
    for (const t of n.tags) {
      if (path.includes(t)) continue
      const node = tags.get(t) ?? { name: t, count: 0, modified: 0, created: 0, placeholder: false }
      node.count++
      node.modified = Math.max(node.modified, n.modified)
      node.created = Math.max(node.created, n.created)
      tags.set(t, node)
    }
  }
  const pathSet = new Set(path)
  for (const e of emptyTags) {
    const sameParent = e.parent.length === path.length && e.parent.every((p) => pathSet.has(p))
    if (sameParent && !tags.has(e.name) && !pathSet.has(e.name)) {
      tags.set(e.name, { name: e.name, count: 0, modified: Number.MAX_SAFE_INTEGER, created: Number.MAX_SAFE_INTEGER, placeholder: true })
    }
  }
  const directNotes = path.length === 0 ? inPath.filter((n) => n.tags.length === 0) : inPath
  const byNote = compare(sort)
  return {
    tags: [...tags.values()].sort(byNote),
    notes: [...directNotes].sort((a, b) => byNote({ ...a, name: a.title }, { ...b, name: b.title })),
  }
}

/** Visible rows of the tree in display order, for rendering and keyboard navigation. */
export const flattenTree = (
  notes: ReadonlyArray<NoteMeta>,
  emptyTags: ReadonlyArray<{ name: string; parent: ReadonlyArray<string> }>,
  expanded: ReadonlySet<string>,
  sort: SortSpec,
): TreeRow[] => {
  const rows: TreeRow[] = []
  const walk = (path: ReadonlyArray<string>, depth: number) => {
    const { tags, notes: direct } = childrenAt(notes, emptyTags, path, sort)
    for (const node of tags) {
      const childPath = [...path, node.name]
      const item = { kind: 'tag', path: childPath } as const
      const isOpen = expanded.has(pathKey(childPath))
      rows.push({ kind: 'tag', item, depth, node, expanded: isOpen })
      if (isOpen) walk(childPath, depth + 1)
    }
    for (const note of direct) rows.push({ kind: 'note', item: { kind: 'note', path, noteId: note.id }, depth, note })
  }
  walk([], 0)
  return rows
}

/** Tags implied by the current selection: a selected tag contributes its path, a selected note the path it sits in. */
export const tagsOfSelection = (selection: ReadonlyArray<TreeItem>) => {
  const tags = new Set<string>()
  for (const item of selection) for (const t of item.path) tags.add(t)
  return [...tags]
}
