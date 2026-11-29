import { z } from 'zod'
import { create } from 'zustand'
import { noteIdSchema, type NoteId } from '../../shared'

/**
 * The workspace: a tree of splits whose leaves are tab groups, like Obsidian or VS Code.
 * A group always holds at least one tab; closing the last tab of a group removes the group
 * unless it is the only one left.
 */
const viewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('note'), noteId: noteIdSchema, mode: z.enum(['edit', 'read']) }),
  z.object({ kind: z.literal('history'), noteId: noteIdSchema }),
  z.object({ kind: z.literal('empty') }),
])
export type View = z.infer<typeof viewSchema>

const tabSchema = z.object({ id: z.string(), view: viewSchema, back: z.array(viewSchema), forward: z.array(viewSchema) })
export type Tab = z.infer<typeof tabSchema>

const groupSchema = z.object({ kind: z.literal('group'), id: z.string(), tabs: z.array(tabSchema).min(1), activeTabId: z.string() })
export type Group = z.infer<typeof groupSchema>

export type Split = { kind: 'split'; id: string; dir: 'row' | 'column'; children: LayoutNode[]; sizes: number[] }
export type LayoutNode = Group | Split

const nodeSchema: z.ZodType<LayoutNode> = z.lazy(() =>
  z.union([
    groupSchema,
    z.object({
      kind: z.literal('split'),
      id: z.string(),
      dir: z.enum(['row', 'column']),
      children: z.array(nodeSchema).min(2),
      sizes: z.array(z.number()),
    }),
  ]),
)

const layoutSchema = z.object({ root: nodeSchema, activeGroupId: z.string() })

export type Edge = 'left' | 'right' | 'top' | 'bottom'

export type OpenTarget =
  | { readonly kind: 'current' }
  | { readonly kind: 'newTab'; readonly groupId?: string; readonly index?: number; readonly background?: boolean }
  | { readonly kind: 'split'; readonly groupId?: string; readonly edge: Edge }

type LayoutState = {
  readonly root: LayoutNode
  readonly activeGroupId: string
  readonly closed: ReadonlyArray<View>
}

const newId = () => Math.random().toString(36).slice(2, 10)
const newTab = (view: View): Tab => ({ id: newId(), view, back: [], forward: [] })
const newGroup = (tab: Tab): Group => ({ kind: 'group', id: newId(), tabs: [tab], activeTabId: tab.id })

const groups = (node: LayoutNode): Group[] => (node.kind === 'group' ? [node] : node.children.flatMap(groups))

const mapNode = (node: LayoutNode, fn: (g: Group) => LayoutNode | undefined): LayoutNode | undefined => {
  if (node.kind === 'group') return fn(node)
  const children: LayoutNode[] = []
  const sizes: number[] = []
  node.children.forEach((c, i) => {
    const next = mapNode(c, fn)
    if (next === undefined) return
    // Splitting a group in the same direction as its parent merges into the parent.
    if (next.kind === 'split' && next.dir === node.dir && c.kind === 'group') {
      const share = node.sizes[i] ?? 1
      const total = next.sizes.reduce((a, b) => a + b, 0)
      next.children.forEach((nc, j) => {
        children.push(nc)
        sizes.push((share * (next.sizes[j] ?? 1)) / total)
      })
      return
    }
    children.push(next)
    sizes.push(node.sizes[i] ?? 1)
  })
  if (children.length === 0) return undefined
  if (children.length === 1) return children[0]
  return { ...node, children, sizes }
}

const updateGroup = (root: LayoutNode, groupId: string, fn: (g: Group) => LayoutNode | undefined) =>
  mapNode(root, (g) => (g.id === groupId ? fn(g) : g))

export const findGroup = (root: LayoutNode, groupId: string) => groups(root).find((g) => g.id === groupId)
export const allGroups = groups
export const activeTabOf = (g: Group) => g.tabs.find((t) => t.id === g.activeTabId) ?? g.tabs[0]
export const groupOfTab = (root: LayoutNode, tabId: string) => groups(root).find((g) => g.tabs.some((t) => t.id === tabId))

const sameView = (a: View, b: View) =>
  a.kind === b.kind && (a.kind === 'empty' || (b.kind !== 'empty' && a.noteId === b.noteId))

const initialLayout = (): Pick<LayoutState, 'root' | 'activeGroupId'> => {
  const g = newGroup(newTab({ kind: 'empty' }))
  return { root: g, activeGroupId: g.id }
}

export const useLayout = create<LayoutState>(() => ({ ...initialLayout(), closed: [] }))

const set = (fn: (s: LayoutState) => Partial<LayoutState>) => useLayout.setState(fn)

/** Wraps `group` and a new group holding `tab` into a split on the given edge. */
const splitWith = (group: Group, tab: Tab, edge: Edge): { node: LayoutNode; created: Group } => {
  const created = newGroup(tab)
  const dir = edge === 'left' || edge === 'right' ? 'row' : 'column'
  const children = edge === 'left' || edge === 'top' ? [created, group] : [group, created]
  return { node: { kind: 'split', id: newId(), dir, children, sizes: [1, 1] }, created }
}

const withoutTab = (g: Group, tabId: string): Group | undefined => {
  const index = g.tabs.findIndex((t) => t.id === tabId)
  const tabs = g.tabs.filter((t) => t.id !== tabId)
  if (tabs.length === 0) return undefined
  const activeTabId =
    g.activeTabId === tabId ? (tabs[Math.min(index, tabs.length - 1)] ?? tabs[0])?.id ?? '' : g.activeTabId
  return { ...g, tabs, activeTabId }
}

/** Removes a tab, closing its group when it was the last tab, but never leaving the workspace empty. */
const removeTab = (s: Pick<LayoutState, 'root' | 'activeGroupId'>, tabId: string) => {
  const group = groupOfTab(s.root, tabId)
  if (group === undefined) return s
  const root = updateGroup(s.root, group.id, (g) => withoutTab(g, tabId))
  if (root === undefined) return initialLayout()
  const activeGroupId = findGroup(root, s.activeGroupId) !== undefined ? s.activeGroupId : (groups(root)[0]?.id ?? '')
  return { root, activeGroupId }
}

export const layout = {
  get: () => useLayout.getState(),

  activeGroup: () => {
    const s = useLayout.getState()
    return findGroup(s.root, s.activeGroupId) ?? groups(s.root)[0]
  },

  activeTab: () => {
    const g = layout.activeGroup()
    return g === undefined ? undefined : activeTabOf(g)
  },

  /** Opens a view. Returns the tab id that shows it. */
  open: (view: View, target: OpenTarget): string => {
    const s = useLayout.getState()
    const groupId = (target.kind !== 'current' ? target.groupId : undefined) ?? s.activeGroupId
    const group = findGroup(s.root, groupId) ?? groups(s.root)[0]
    if (group === undefined) throw new Error('layout has no groups')

    if (target.kind === 'current') {
      const tab = activeTabOf(group)
      if (tab === undefined) throw new Error('group has no tabs')
      if (sameView(tab.view, view)) {
        set(() => ({ activeGroupId: group.id }))
        return tab.id
      }
      const replaced: Tab = { ...tab, view, back: tab.view.kind === 'empty' ? tab.back : [...tab.back, tab.view], forward: [] }
      set((st) => ({
        root: updateGroup(st.root, group.id, (g) => ({ ...g, tabs: g.tabs.map((t) => (t.id === tab.id ? replaced : t)) })) ?? st.root,
        activeGroupId: group.id,
      }))
      return tab.id
    }

    const tab = newTab(view)
    if (target.kind === 'newTab') {
      set((st) => ({
        root:
          updateGroup(st.root, group.id, (g) => {
            const activeIndex = g.tabs.findIndex((t) => t.id === g.activeTabId)
            const index = target.index ?? activeIndex + 1
            const tabs = [...g.tabs.slice(0, index), tab, ...g.tabs.slice(index)]
            return { ...g, tabs, activeTabId: target.background === true ? g.activeTabId : tab.id }
          }) ?? st.root,
        activeGroupId: target.background === true ? st.activeGroupId : group.id,
      }))
      return tab.id
    }

    let created: Group | undefined
    set((st) => ({
      root:
        updateGroup(st.root, group.id, (g) => {
          const r = splitWith(g, tab, target.edge)
          created = r.created
          return r.node
        }) ?? st.root,
    }))
    if (created !== undefined) set(() => ({ activeGroupId: created?.id ?? '' }))
    return tab.id
  },

  setView: (tabId: string, view: View) =>
    set((s) => {
      const g = groupOfTab(s.root, tabId)
      if (g === undefined) return {}
      return { root: updateGroup(s.root, g.id, (gg) => ({ ...gg, tabs: gg.tabs.map((t) => (t.id === tabId ? { ...t, view } : t)) })) ?? s.root }
    }),

  activate: (tabId: string) =>
    set((s) => {
      const g = groupOfTab(s.root, tabId)
      if (g === undefined) return {}
      return { root: updateGroup(s.root, g.id, (gg) => ({ ...gg, activeTabId: tabId })) ?? s.root, activeGroupId: g.id }
    }),

  activateGroup: (groupId: string) => set(() => ({ activeGroupId: groupId })),

  close: (tabId: string) =>
    set((s) => {
      const tab = groupOfTab(s.root, tabId)?.tabs.find((t) => t.id === tabId)
      const closed = tab !== undefined && tab.view.kind !== 'empty' ? [...s.closed, tab.view].slice(-30) : s.closed
      return { ...removeTab(s, tabId), closed }
    }),

  closeOthers: (tabId: string) =>
    set((s) => {
      const g = groupOfTab(s.root, tabId)
      if (g === undefined) return {}
      return { root: updateGroup(s.root, g.id, (gg) => ({ ...gg, tabs: gg.tabs.filter((t) => t.id === tabId), activeTabId: tabId })) ?? s.root }
    }),

  reopenClosed: () => {
    const view = useLayout.getState().closed.at(-1)
    if (view === undefined) return
    set((s) => ({ closed: s.closed.slice(0, -1) }))
    layout.open(view, { kind: 'newTab' })
  },

  /** Ctrl+Tab / Ctrl+Shift+Tab: cycle through the tabs of the active group, wrapping around. */
  cycle: (delta: 1 | -1) => {
    const g = layout.activeGroup()
    if (g === undefined) return
    const i = g.tabs.findIndex((t) => t.id === g.activeTabId)
    const next = g.tabs[(i + delta + g.tabs.length) % g.tabs.length]
    if (next !== undefined) layout.activate(next.id)
  },

  /** Cmd+1..8 pick a tab, Cmd+9 the last one, like Chrome. */
  selectIndex: (n: number) => {
    const g = layout.activeGroup()
    if (g === undefined) return
    const tab = n === 9 ? g.tabs.at(-1) : g.tabs[n - 1]
    if (tab !== undefined) layout.activate(tab.id)
  },

  /** Moves a tab into another group at `index`, or into a new split next to it. */
  move: (tabId: string, to: { groupId: string; index: number } | { groupId: string; edge: Edge }) =>
    set((s) => {
      const from = groupOfTab(s.root, tabId)
      const tab = from?.tabs.find((t) => t.id === tabId)
      if (from === undefined || tab === undefined) return {}
      if ('index' in to && from.id === to.groupId) {
        const without = from.tabs.filter((t) => t.id !== tabId)
        const oldIndex = from.tabs.findIndex((t) => t.id === tabId)
        const index = to.index > oldIndex ? to.index - 1 : to.index
        const tabs = [...without.slice(0, index), tab, ...without.slice(index)]
        return { root: updateGroup(s.root, from.id, (g) => ({ ...g, tabs, activeTabId: tabId })) ?? s.root, activeGroupId: from.id }
      }
      if ('edge' in to && from.id === to.groupId && from.tabs.length === 1) return {}
      // Insert first, then remove, so removing the source group cannot orphan the target.
      let targetGroupId = to.groupId
      let root =
        updateGroup(s.root, to.groupId, (g) => {
          if ('index' in to) {
            const tabs = [...g.tabs.slice(0, to.index), tab, ...g.tabs.slice(to.index)]
            return { ...g, tabs, activeTabId: tabId }
          }
          const moved = { ...tab, id: newId() }
          const r = splitWith(g, moved, to.edge)
          targetGroupId = r.created.id
          return r.node
        }) ?? s.root
      // When moved by index the same tab id briefly lives in both groups; drop it from the source only.
      root = updateGroup(root, from.id, (g) => withoutTab(g, tabId)) ?? root
      return { root, activeGroupId: targetGroupId }
    }),

  resize: (splitId: string, sizes: number[]) => {
    const visit = (node: LayoutNode): LayoutNode =>
      node.kind === 'group' ? node : node.id === splitId ? { ...node, sizes } : { ...node, children: node.children.map(visit) }
    set((s) => ({ root: visit(s.root) }))
  },

  back: (tabId: string) => layout.travel(tabId, -1),
  forward: (tabId: string) => layout.travel(tabId, 1),
  travel: (tabId: string, direction: -1 | 1) =>
    set((s) => {
      const g = groupOfTab(s.root, tabId)
      if (g === undefined) return {}
      const tabs = g.tabs.map((t) => {
        if (t.id !== tabId) return t
        if (direction === -1) {
          const view = t.back.at(-1)
          return view === undefined ? t : { ...t, view, back: t.back.slice(0, -1), forward: [t.view, ...t.forward] }
        }
        const view = t.forward[0]
        return view === undefined ? t : { ...t, view, back: [...t.back, t.view], forward: t.forward.slice(1) }
      })
      return { root: updateGroup(s.root, g.id, (gg) => ({ ...gg, tabs })) ?? s.root }
    }),

  /** A note left the vault: close tabs showing it and drop it from navigation history. */
  forgetNote: (noteId: NoteId) => {
    const shows = (v: View) => v.kind !== 'empty' && v.noteId === noteId
    const s = useLayout.getState()
    let next: Pick<LayoutState, 'root' | 'activeGroupId'> = s
    for (const g of groups(s.root)) for (const t of g.tabs) if (shows(t.view)) next = removeTab(next, t.id)
    const clean = (node: LayoutNode): LayoutNode =>
      node.kind === 'group'
        ? { ...node, tabs: node.tabs.map((t) => ({ ...t, back: t.back.filter((v) => !shows(v)), forward: t.forward.filter((v) => !shows(v)) })) }
        : { ...node, children: node.children.map(clean) }
    useLayout.setState({ root: clean(next.root), activeGroupId: next.activeGroupId, closed: s.closed.filter((v) => !shows(v)) })
  },

  /** Restores the layout saved for this window (or the vault's last layout) and keeps saving it. */
  persist: (key: string, initialNote: NoteId | undefined) => {
    const saved = sessionStorage.getItem(key) ?? localStorage.getItem(key)
    const parsed = saved === null || initialNote !== undefined ? undefined : layoutSchema.safeParse(JSON.parse(saved))
    if (parsed?.success === true) useLayout.setState({ root: parsed.data.root, activeGroupId: parsed.data.activeGroupId })
    if (initialNote !== undefined) {
      const g = newGroup(newTab({ kind: 'note', noteId: initialNote, mode: 'edit' }))
      useLayout.setState({ root: g, activeGroupId: g.id })
    }
    return useLayout.subscribe((s) => {
      const text = JSON.stringify({ root: s.root, activeGroupId: s.activeGroupId })
      sessionStorage.setItem(key, text)
      localStorage.setItem(key, text)
    })
  },
}
