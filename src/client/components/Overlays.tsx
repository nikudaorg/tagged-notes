import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createNote, openNote, selectedTags } from '../actions'
import { commands, activeNote } from '../commands'
import { formatKeys } from '../platform'
import { activeTabOf, allNotes, findGroup, layout, textSettings, ui, useLayout, useNotes, useUi, type OpenTarget, type TextSetting, type Theme } from '../state'
import type { NoteMeta } from '../../shared'
import { editorRegistry } from './editorRegistry'
import { TagInput } from './TagBar'

export function ContextMenu() {
  const menu = useUi((s) => s.menu)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [cursor, setCursor] = useState(-1)

  useLayoutEffect(() => {
    if (menu === undefined || ref.current === null) return
    const r = ref.current.getBoundingClientRect()
    setPos({ x: Math.min(menu.x, innerWidth - r.width - 8), y: Math.min(menu.y, innerHeight - r.height - 8) })
    setCursor(-1)
    ref.current.focus()
  }, [menu])

  useEffect(() => {
    if (menu === undefined) return
    const close = (e: Event) => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return
      ui.closeMenu()
    }
    window.addEventListener('mousedown', close, true)
    window.addEventListener('blur', ui.closeMenu)
    window.addEventListener('resize', ui.closeMenu)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('blur', ui.closeMenu)
      window.removeEventListener('resize', ui.closeMenu)
    }
  }, [menu])

  if (menu === undefined) return null
  const runnable = menu.items.flatMap((item, i) => (item.kind === 'item' && item.disabled !== true ? [i] : []))
  const run = (i: number) => {
    const item = menu.items[i]
    if (item?.kind !== 'item' || item.disabled === true) return
    ui.closeMenu()
    item.run()
  }
  return (
    <div
      ref={ref}
      className="menu"
      role="menu"
      tabIndex={-1}
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={(e) => {
        const at = runnable.indexOf(cursor)
        if (e.key === 'ArrowDown') setCursor(runnable[(at + 1) % runnable.length] ?? -1)
        else if (e.key === 'ArrowUp') setCursor(runnable[(at - 1 + runnable.length) % runnable.length] ?? -1)
        else if (e.key === 'Enter') run(cursor)
        else if (e.key === 'Escape') ui.closeMenu()
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {menu.items.map((item, i) =>
        item.kind === 'separator' ? (
          <div key={i} className="menu-separator" role="separator" />
        ) : (
          <div
            key={i}
            role="menuitem"
            aria-disabled={item.disabled === true}
            className={`menu-item${item.danger === true ? ' is-danger' : ''}${item.disabled === true ? ' is-disabled' : ''}${cursor === i ? ' is-selected' : ''}`}
            onMouseEnter={() => setCursor(i)}
            onClick={() => run(i)}
          >
            <span className="menu-item-label">{item.label}</span>
            {item.hint !== undefined && <span className="menu-item-hint">{item.hint}</span>}
          </div>
        ),
      )}
    </div>
  )
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast${t.tone === 'error' ? ' is-error' : ''}`}>
          <span>{t.message}</span>
          {t.action !== undefined && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                t.action?.run()
                ui.dismiss(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => ui.dismiss(t.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

/** Subsequence match, rewarding consecutive letters and word starts. Undefined when it does not match. */
const fuzzyScore = (query: string, text: string) => {
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  if (q === '') return 0
  const direct = t.indexOf(q)
  if (direct >= 0) return 1000 - direct * 2 - (t.length - q.length) * 0.1 + (direct === 0 ? 200 : 0)
  let score = 0
  let ti = 0
  let streak = 0
  for (const ch of q) {
    const found = t.indexOf(ch, ti)
    if (found === -1) return undefined
    streak = found === ti ? streak + 1 : 0
    score += 10 + streak * 5 + (found === 0 || /[\s\-_/]/.test(t[found - 1] ?? '') ? 15 : 0) - (found - ti)
    ti = found + 1
  }
  return score
}

function ListModal<T>({
  placeholder,
  items,
  render,
  onPick,
  footer,
  onQueryEnter,
}: {
  placeholder: string
  items: (query: string) => ReadonlyArray<T>
  render: (item: T, query: string) => React.ReactNode
  onPick: (item: T, e: React.KeyboardEvent | React.MouseEvent) => void
  footer: React.ReactNode
  onQueryEnter?: (query: string, e: React.KeyboardEvent) => boolean
}) {
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const list = useMemo(() => items(query), [items, query])
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => setCursor(0), [query])
  useEffect(() => {
    listRef.current?.children[cursor]?.scrollIntoView({ block: 'nearest' })
  }, [cursor])
  return (
    <div className="prompt">
      <input
        className="prompt-input"
        autoFocus
        placeholder={placeholder}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) {
            e.preventDefault()
            setCursor((c) => Math.min(c + 1, list.length - 1))
          } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) {
            e.preventDefault()
            setCursor((c) => Math.max(c - 1, 0))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            if (onQueryEnter?.(query, e) === true) return
            const item = list[cursor]
            if (item !== undefined) onPick(item, e)
          } else if (e.key === 'Escape') {
            ui.closeModal()
          }
        }}
      />
      <div className="prompt-results" ref={listRef} role="listbox">
        {list.map((item, i) => (
          <div
            key={i}
            role="option"
            aria-selected={i === cursor}
            className={`prompt-item${i === cursor ? ' is-selected' : ''}`}
            onMouseMove={() => setCursor(i)}
            onClick={(e) => onPick(item, e)}
          >
            {render(item, query)}
          </div>
        ))}
        {list.length === 0 && <div className="prompt-empty">No matches.</div>}
      </div>
      <div className="prompt-footer">{footer}</div>
    </div>
  )
}

function Switcher({ purpose }: { purpose: 'open' | 'link' }) {
  const notes = useNotes((s) => s.notes)
  const items = useMemo(() => {
    const all = allNotes(notes)
    return (query: string): NoteMeta[] => {
      if (query.trim() === '') return [...all].sort((a, b) => b.modified - a.modified).slice(0, 50)
      return all
        .flatMap((n) => {
          const s = fuzzyScore(query.trim(), n.title)
          const tagScore = n.tags.some((t) => t.toLowerCase().includes(query.trim().toLowerCase())) ? 1 : undefined
          const score = s ?? (tagScore !== undefined ? -100 : undefined)
          return score === undefined ? [] : [{ n, score }]
        })
        .sort((a, b) => b.score - a.score || b.n.modified - a.n.modified)
        .slice(0, 50)
        .map((x) => x.n)
    }
  }, [notes])

  const insertLink = (title: string) => {
    const tab = layout.activeTab()
    const view = tab === undefined ? undefined : editorRegistry.get(tab.id)
    if (view === undefined) return
    const at = view.state.selection.main
    const text = `[[${title}]]`
    view.dispatch({ changes: { from: at.from, to: at.to, insert: text }, selection: { anchor: at.from + text.length } })
    view.focus()
  }

  return (
    <ListModal
      placeholder={purpose === 'open' ? 'Find or create a note…' : 'Link to note…'}
      items={items}
      render={(n) => (
        <>
          <span className="prompt-item-title">{n.title}</span>
          {n.tags.length > 0 && <span className="prompt-item-meta">{n.tags.join(', ')}</span>}
        </>
      )}
      onPick={(n, e) => {
        ui.closeModal()
        if (purpose === 'link') return insertLink(n.title)
        const target: OpenTarget = !(e.metaKey || e.ctrlKey) ? { kind: 'current' } : e.altKey ? { kind: 'split', edge: 'right' } : { kind: 'newTab' }
        openNote(n.id, target)
      }}
      onQueryEnter={(query, e) => {
        if (!e.shiftKey || query.trim() === '') return false
        ui.closeModal()
        const title = query.trim()
        if (purpose === 'link') {
          insertLink(title)
          const from = activeNote()?.noteId
          void createNote({ title, tags: from === undefined ? [] : (notes[from]?.tags ?? []), target: { kind: 'newTab', background: true } })
        } else {
          void createNote({ title, tags: selectedTags() })
        }
        return true
      }}
      footer={
        <>
          <span><kbd>↑↓</kbd> navigate</span>
          <span><kbd>↵</kbd> {purpose === 'open' ? 'open' : 'insert link'}</span>
          {purpose === 'open' && <span><kbd>{formatKeys('Mod-Enter')}</kbd> new tab</span>}
          <span><kbd>{formatKeys('Shift-Enter')}</kbd> create</span>
          <span><kbd>esc</kbd> close</span>
        </>
      }
    />
  )
}

function Palette() {
  const items = useMemo(() => {
    const available = commands.filter((c) => c.needsNote !== true || activeNote() !== undefined).filter((c) => !/^tab\.\d$/.test(c.id))
    return (query: string) =>
      query.trim() === ''
        ? available
        : available
            .flatMap((c) => {
              const s = fuzzyScore(query.trim(), c.name)
              return s === undefined ? [] : [{ c, s }]
            })
            .sort((a, b) => b.s - a.s)
            .map((x) => x.c)
  }, [])
  return (
    <ListModal
      placeholder="Type a command…"
      items={items}
      render={(c) => (
        <>
          <span className="prompt-item-title">{c.name}</span>
          {c.keys?.[0] !== undefined && <kbd className="prompt-item-keys">{formatKeys(c.keys[0])}</kbd>}
        </>
      )}
      onPick={(c) => {
        ui.closeModal()
        c.run()
      }}
      footer={
        <>
          <span><kbd>↑↓</kbd> navigate</span>
          <span><kbd>↵</kbd> run</span>
          <span><kbd>esc</kbd> close</span>
        </>
      }
    />
  )
}

function Confirm({ modal }: { modal: Extract<NonNullable<ReturnType<typeof useUi.getState>['modal']>, { kind: 'confirm' }> }) {
  return (
    <div className="dialog" role="alertdialog" aria-labelledby="confirm-title">
      <h2 id="confirm-title" className="dialog-title">{modal.title}</h2>
      <p className="dialog-text">{modal.message}</p>
      <div className="dialog-buttons">
        <button type="button" className="button" onClick={ui.closeModal}>
          Cancel
        </button>
        <button
          type="button"
          autoFocus
          className={`button ${modal.danger ? 'mod-warning' : 'mod-cta'}`}
          onClick={() => {
            ui.closeModal()
            modal.onConfirm()
          }}
        >
          {modal.confirmLabel}
        </button>
      </div>
    </div>
  )
}

function TagPicker({ title, onPick }: { title: string; onPick: (tag: string) => void }) {
  return (
    <div className="dialog">
      <h2 className="dialog-title">{title}</h2>
      <TagInput
        exclude={[]}
        placeholder="Tag name"
        autoFocus
        onAdd={(t) => {
          ui.closeModal()
          onPick(t)
        }}
        onEscape={ui.closeModal}
      />
    </div>
  )
}

const shortcutGroups: ReadonlyArray<[string, ReadonlyArray<string>]> = [
  ['Notes', ['note.new', 'daily.open', 'switcher.open', 'search.open', 'palette.open', 'note.addTag', 'note.rename', 'note.insertLink']],
  ['Tabs and panes', ['tab.new', 'tab.close', 'tab.reopen', 'tab.next', 'tab.prev', 'view.splitRight', 'view.splitDown', 'nav.back', 'nav.forward', 'view.toggleReading']],
]

const editorShortcuts: ReadonlyArray<[string, string]> = [
  ['Mod-b', 'Bold'],
  ['Mod-i', 'Italic'],
  ['Mod-Shift-h', 'Highlight'],
  ['Mod-k', 'Markdown link'],
  ['Mod-l', 'Toggle checkbox'],
  ['Mod-Enter', 'Open or close toggle item'],
  ['Alt-Enter', 'Follow link under cursor'],
  ['Mod-f', 'Find in note'],
]

const treeShortcuts: ReadonlyArray<[string, string]> = [
  ['Enter', 'Rename'],
  ['Delete', 'Move to trash (empty untitled notes are deleted)'],
  ['Mod-c', 'Copy notes'],
  ['Mod-v', 'Paste copies with the selected tags'],
  ['Mod-Enter', 'Open and start typing'],
]

const textSettingDescriptions: { readonly [K in TextSetting]: string } = {
  lineHeight: 'Space between the lines of a paragraph, as a multiple of the text size.',
  paragraphSpacing: 'Extra space after each paragraph and list item, in multiples of the text size.',
}

function TextSettingRow({ setting }: { setting: TextSetting }) {
  const value = useUi((s) => s.text[setting])
  const { name, min, max, step, initial, unit } = textSettings[setting]
  return (
    <div className="setting">
      <div>
        <div className="setting-name">{name}</div>
        <div className="setting-desc">{textSettingDescriptions[setting]}</div>
      </div>
      <div className="setting-range">
        {value !== initial && (
          <button type="button" className="setting-reset" onClick={() => ui.setTextSetting(setting, initial)}>
            Reset
          </button>
        )}
        <output>{unit === '' ? value.toFixed(2) : `${value.toFixed(2)} ${unit}`}</output>
        <input
          type="range"
          aria-label={name}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => ui.setTextSetting(setting, e.target.valueAsNumber)}
        />
      </div>
    </div>
  )
}

function Settings() {
  const theme = useUi((s) => s.theme)
  const readable = useUi((s) => s.readableWidth)
  const row = (keys: string, label: string) => (
    <li key={keys + label}>
      <span>{label}</span>
      <kbd>{formatKeys(keys)}</kbd>
    </li>
  )
  return (
    <div className="dialog settings">
      <div className="dialog-header">
        <h2 className="dialog-title">Settings</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={ui.closeModal}>
          <X size={16} />
        </button>
      </div>
      <div className="setting">
        <div>
          <div className="setting-name">Theme</div>
          <div className="setting-desc">Follows your system unless you pick one.</div>
        </div>
        <select value={theme} onChange={(e) => ui.setTheme(e.target.value as Theme)}>
          <option value="system">Adapt to system</option>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </div>
      <div className="setting">
        <div>
          <div className="setting-name">Readable line length</div>
          <div className="setting-desc">Limit the width of notes so long lines stay easy to read.</div>
        </div>
        <input type="checkbox" className="toggle" checked={readable} onChange={(e) => ui.setReadableWidth(e.target.checked)} />
      </div>
      <TextSettingRow setting="lineHeight" />
      <TextSettingRow setting="paragraphSpacing" />
      <h3 className="setting-heading">Keyboard shortcuts</h3>
      <p className="setting-desc">
        Install the app (browser menu → Install) or open it as an app window so the browser passes {formatKeys('Ctrl-Tab')}, {formatKeys('Mod-w')}, {formatKeys('Mod-t')} and {formatKeys('Mod-n')} to it.
      </p>
      <div className="shortcut-columns">
        {shortcutGroups.map(([title, ids]) => (
          <section key={title}>
            <h4>{title}</h4>
            <ul className="shortcut-list">
              {ids.map((id) => {
                const c = commands.find((x) => x.id === id)
                return c?.keys?.[0] === undefined ? null : row(c.keys[0], c.name)
              })}
            </ul>
          </section>
        ))}
        <section>
          <h4>Editor</h4>
          <ul className="shortcut-list">{editorShortcuts.map(([k, l]) => row(k, l))}</ul>
        </section>
        <section>
          <h4>File tree</h4>
          <ul className="shortcut-list">{treeShortcuts.map(([k, l]) => row(k, l))}</ul>
        </section>
      </div>
    </div>
  )
}

export function Modal() {
  const modal = useUi((s) => s.modal)
  useEffect(() => {
    if (modal === undefined) return
    const previous = document.activeElement
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') ui.closeModal()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [modal])
  if (modal === undefined) return null
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && ui.closeModal()}>
      {modal.kind === 'switcher' && <Switcher purpose={modal.purpose} />}
      {modal.kind === 'palette' && <Palette />}
      {modal.kind === 'confirm' && <Confirm modal={modal} />}
      {modal.kind === 'tagPicker' && <TagPicker title={modal.title} onPick={modal.onPick} />}
      {modal.kind === 'settings' && <Settings />}
    </div>
  )
}

export function StatusBar() {
  const counts = useUi((s) => s.counts)
  const editing = useLayout((s) => {
    const g = findGroup(s.root, s.activeGroupId)
    const tab = g === undefined ? undefined : activeTabOf(g)
    return tab?.view.kind === 'note' && tab.view.mode === 'edit'
  })
  if (counts === undefined || !editing) return null
  return (
    <div className="status-bar" aria-live="off">
      <span>
        {counts.words.toLocaleString()} {counts.words === 1 ? 'word' : 'words'}
        {counts.selection ? ' selected' : ''}
      </span>
      <span>
        {counts.chars.toLocaleString()} {counts.chars === 1 ? 'character' : 'characters'}
      </span>
    </div>
  )
}

