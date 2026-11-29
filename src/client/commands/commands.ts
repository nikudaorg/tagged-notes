import {
  copyNotes,
  createNote,
  deleteNotes,
  exportPdf,
  openDailyNote,
  openHistory,
  openInNewWindow,
  toggleReading,
} from '../actions'
import { appBase } from '../api'
import { matchKeys } from '../platform'
import { layout, noteById, sidebar, ui, workspace } from '../state'

export type Command = {
  readonly id: string
  readonly name: string
  readonly keys?: ReadonlyArray<string>
  /** Commands that need an open note are hidden from the palette without one. */
  readonly needsNote?: boolean
  readonly run: () => void
}

/** The note in the active tab, if the active tab shows one. */
export const activeNote = () => {
  const tab = layout.activeTab()
  if (tab === undefined || tab.view.kind === 'empty') return undefined
  return { tab, noteId: tab.view.noteId, view: tab.view }
}

const withNote = (fn: (a: NonNullable<ReturnType<typeof activeNote>>) => void) => () => {
  const a = activeNote()
  if (a !== undefined) fn(a)
}

export const commands: ReadonlyArray<Command> = [
  { id: 'note.new', name: 'Create new note', keys: ['Mod-n'], run: () => void createNote() },
  { id: 'note.newTab', name: 'Create new note in new tab', keys: ['Mod-Shift-n'], run: () => void createNote({ target: { kind: 'newTab' } }) },
  { id: 'daily.open', name: "Open today's daily note", keys: ['Alt-d'], run: () => void openDailyNote() },
  { id: 'switcher.open', name: 'Open quick switcher', keys: ['Mod-o'], run: () => ui.openModal({ kind: 'switcher', purpose: 'open' }) },
  { id: 'palette.open', name: 'Open command palette', keys: ['Mod-p'], run: () => ui.openModal({ kind: 'palette' }) },
  {
    id: 'search.open',
    name: 'Search all notes',
    keys: ['Mod-Shift-f'],
    run: () => {
      sidebar.set({ panel: 'search', open: true })
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.search-input')?.select())
    },
  },
  { id: 'tab.new', name: 'New tab', keys: ['Mod-t'], run: () => void layout.open({ kind: 'empty' }, { kind: 'newTab' }) },
  {
    id: 'tab.close',
    name: 'Close current tab',
    keys: ['Mod-w'],
    run: () => {
      const tab = layout.activeTab()
      if (tab !== undefined) layout.close(tab.id)
    },
  },
  { id: 'tab.reopen', name: 'Reopen closed tab', keys: ['Mod-Shift-t'], run: () => layout.reopenClosed() },
  { id: 'tab.next', name: 'Go to next tab', keys: ['Ctrl-Tab', 'Ctrl-PageDown', 'Mod-Shift-]'], run: () => layout.cycle(1) },
  { id: 'tab.prev', name: 'Go to previous tab', keys: ['Ctrl-Shift-Tab', 'Ctrl-PageUp', 'Mod-Shift-['], run: () => layout.cycle(-1) },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
    id: `tab.${n}`,
    name: n === 9 ? 'Go to last tab' : `Go to tab ${n}`,
    keys: [`Mod-${n}`],
    run: () => layout.selectIndex(n),
  })),
  {
    id: 'nav.back',
    name: 'Navigate back',
    keys: ['Mod-Alt-ArrowLeft'],
    run: () => {
      const tab = layout.activeTab()
      if (tab !== undefined) layout.back(tab.id)
    },
  },
  {
    id: 'nav.forward',
    name: 'Navigate forward',
    keys: ['Mod-Alt-ArrowRight'],
    run: () => {
      const tab = layout.activeTab()
      if (tab !== undefined) layout.forward(tab.id)
    },
  },
  { id: 'view.toggleReading', name: 'Toggle reading view', keys: ['Mod-e'], needsNote: true, run: withNote((a) => toggleReading(a.tab.id, a.view)) },
  {
    id: 'view.splitRight',
    name: 'Split right',
    keys: ['Mod-\\'],
    run: () => {
      const a = activeNote()
      layout.open(a?.view.kind === 'note' ? { ...a.view } : { kind: 'empty' }, { kind: 'split', edge: 'right' })
    },
  },
  {
    id: 'view.splitDown',
    name: 'Split down',
    keys: ['Mod-Shift-\\'],
    run: () => {
      const a = activeNote()
      layout.open(a?.view.kind === 'note' ? { ...a.view } : { kind: 'empty' }, { kind: 'split', edge: 'bottom' })
    },
  },
  { id: 'sidebar.toggle', name: 'Toggle left sidebar', keys: ['Mod-Shift-e'], run: () => sidebar.set({ open: !sidebar.get().open }) },
  {
    id: 'sidebar.focus',
    name: 'Show file tree',
    keys: ['Mod-Shift-1'],
    run: () => {
      sidebar.set({ panel: 'files', open: true })
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.file-tree')?.focus())
    },
  },
  { id: 'trash.show', name: 'Show trash', run: () => sidebar.set({ panel: 'trash', open: true }) },
  {
    id: 'note.addTag',
    name: 'Add tag to current note',
    keys: ['Alt-t'],
    needsNote: true,
    run: () => document.querySelector<HTMLInputElement>('.workspace-group.is-active .tag-input')?.focus(),
  },
  {
    id: 'note.rename',
    name: 'Rename current note',
    keys: ['F2'],
    needsNote: true,
    run: () => {
      const el = document.querySelector<HTMLElement>('.workspace-group.is-active .inline-title')
      el?.focus()
      if (el !== null && el !== undefined) document.getSelection()?.selectAllChildren(el)
    },
  },
  { id: 'note.insertLink', name: 'Insert link to note', keys: ['Mod-Shift-k'], needsNote: true, run: () => ui.openModal({ kind: 'switcher', purpose: 'link' }) },
  {
    id: 'note.attach',
    name: 'Attach file',
    needsNote: true,
    run: () => document.querySelector<HTMLInputElement>('.workspace-group.is-active .attach-input')?.click(),
  },
  { id: 'note.history', name: 'Open version history', needsNote: true, run: withNote((a) => openHistory(a.noteId)) },
  { id: 'note.exportPdf', name: 'Export to PDF', needsNote: true, run: withNote((a) => void exportPdf(a.noteId)) },
  { id: 'note.newWindow', name: 'Open current note in new window', needsNote: true, run: withNote((a) => openInNewWindow(a.noteId)) },
  { id: 'note.copyLink', name: 'Copy link to current note', needsNote: true, run: withNote((a) => copyNotes([a.noteId])) },
  {
    id: 'note.reveal',
    name: 'Reveal current note in file tree',
    needsNote: true,
    run: withNote((a) => {
      const note = noteById(a.noteId)
      if (note === undefined) return
      sidebar.set({ panel: 'files', open: true })
      sidebar.select([{ kind: 'note', path: [], noteId: note.id }])
      const first = note.tags[0]
      if (first !== undefined) {
        sidebar.toggleExpanded(encodeURIComponent(first), true)
        sidebar.select([{ kind: 'note', path: [first], noteId: note.id }])
      }
    }),
  },
  { id: 'note.delete', name: 'Delete current note', needsNote: true, run: withNote((a) => void deleteNotes([a.noteId])) },
  { id: 'app.settings', name: 'Open settings', keys: ['Mod-,'], run: () => ui.openModal({ kind: 'settings' }) },
  {
    id: 'app.theme',
    name: 'Toggle light and dark theme',
    run: () => {
      const dark = document.documentElement.dataset.theme === 'dark'
      ui.setTheme(dark ? 'light' : 'dark')
    },
  },
  { id: 'vault.switch', name: 'Manage vaults', run: () => window.open(`${appBase}?vaults`, '_self') },
  { id: 'app.save', name: 'Save now', keys: ['Mod-s'], run: () => void workspace().docs.flush() },
]

/** App-wide shortcuts. Runs in the capture phase so it wins over the browser and the editor. */
export const installGlobalKeys = () => {
  const handler = (e: KeyboardEvent) => {
    if (e.isComposing) return
    for (const c of commands) {
      if (c.keys?.some((k) => matchKeys(e, k)) !== true) continue
      e.preventDefault()
      e.stopPropagation()
      if (c.needsNote === true && activeNote() === undefined) return
      c.run()
      return
    }
  }
  window.addEventListener('keydown', handler, { capture: true })
  // Mouse back and forward buttons navigate the active tab, like a browser.
  window.addEventListener('mouseup', (e) => {
    const tab = layout.activeTab()
    if (tab === undefined) return
    if (e.button === 3) layout.back(tab.id)
    if (e.button === 4) layout.forward(tab.id)
  })
  return () => window.removeEventListener('keydown', handler, { capture: true })
}
