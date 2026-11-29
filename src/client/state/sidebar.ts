import { z } from 'zod'
import { create } from 'zustand'
import { sortModes, type NoteId } from '../../shared'
import { itemKey, type SortSpec, type TreeItem } from '../tree'

export type Panel = 'files' | 'search' | 'trash'

type SidebarState = {
  readonly open: boolean
  readonly width: number
  readonly panel: Panel
  readonly expanded: ReadonlySet<string>
  readonly selection: ReadonlyArray<TreeItem>
  /** Anchor for Shift-click and Shift-arrow range selection. */
  readonly anchor: TreeItem | undefined
  /** Key of the row being renamed inline. */
  readonly renaming: string | undefined
  readonly sort: SortSpec
  /** Notes copied with Cmd+C in the file tree. */
  readonly clipboard: ReadonlyArray<NoteId>
  readonly searchQuery: string
}

export const useSidebar = create<SidebarState>(() => ({
  open: true,
  width: 280,
  panel: 'files',
  expanded: new Set(),
  selection: [],
  anchor: undefined,
  renaming: undefined,
  sort: { mode: 'modified', direction: 'desc' },
  clipboard: [],
  searchQuery: '',
}))

const persisted = z.object({
  open: z.boolean(),
  width: z.number().min(160).max(700),
  expanded: z.array(z.string()),
  sort: z.object({ mode: z.enum(sortModes), direction: z.enum(['asc', 'desc']) }),
})

export const sidebar = {
  get: () => useSidebar.getState(),
  set: (patch: Partial<SidebarState>) => useSidebar.setState(patch),

  select: (items: ReadonlyArray<TreeItem>, anchor?: TreeItem) =>
    useSidebar.setState({ selection: items, anchor: anchor ?? items[0] }),

  isSelected: (item: TreeItem) => useSidebar.getState().selection.some((s) => itemKey(s) === itemKey(item)),

  toggleExpanded: (key: string, open?: boolean) =>
    useSidebar.setState((s) => {
      const expanded = new Set(s.expanded)
      const shouldOpen = open ?? !expanded.has(key)
      if (shouldOpen) expanded.add(key)
      else expanded.delete(key)
      return { expanded }
    }),

  collapseAll: () => useSidebar.setState({ expanded: new Set() }),

  persist: (key: string) => {
    const saved = localStorage.getItem(key)
    const parsed = saved === null ? undefined : persisted.safeParse(JSON.parse(saved))
    if (parsed?.success === true) {
      useSidebar.setState({ ...parsed.data, expanded: new Set(parsed.data.expanded) })
    }
    return useSidebar.subscribe((s) => {
      localStorage.setItem(key, JSON.stringify({ open: s.open, width: s.width, expanded: [...s.expanded], sort: s.sort }))
    })
  },
}
