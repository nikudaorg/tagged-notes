import { X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { setNoteTags } from '../actions'
import { allNotes, useNotes } from '../state'
import type { NoteMeta } from '../../shared'

/** All tags in the vault, most used first. */
export const useAllTags = () => {
  const notes = useNotes((s) => s.notes)
  const emptyTags = useNotes((s) => s.emptyTags)
  return useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of allNotes(notes)) for (const t of n.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
    for (const e of emptyTags) if (!counts.has(e.name)) counts.set(e.name, 0)
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t)
  }, [notes, emptyTags])
}

/** A text input that suggests existing tags. Used in the note header and the tag picker. */
export function TagInput({
  exclude,
  onAdd,
  onBackspaceEmpty,
  onEscape,
  placeholder,
  autoFocus = false,
}: {
  exclude: ReadonlyArray<string>
  onAdd: (tag: string) => void
  onBackspaceEmpty?: () => void
  onEscape?: () => void
  placeholder: string
  autoFocus?: boolean
}) {
  const tags = useAllTags()
  const [value, setValue] = useState('')
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const ref = useRef<HTMLInputElement>(null)
  const query = value.trim().toLowerCase()
  const suggestions = tags.filter((t) => !exclude.includes(t) && t.toLowerCase().includes(query)).slice(0, 8)

  const add = (tag: string) => {
    const clean = tag.trim().replace(/^#/, '')
    if (clean === '' || /[,\n]/.test(clean)) return
    onAdd(clean)
    setValue('')
    setIndex(0)
  }

  return (
    <span className="tag-input-wrap">
      <input
        ref={ref}
        className="tag-input"
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-label="Add tag"
        onChange={(e) => {
          const v = e.target.value
          if (v.endsWith(',')) return add(v.slice(0, -1))
          setValue(v)
          setOpen(true)
          setIndex(0)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false)
          if (value.trim() !== '') add(value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setIndex((i) => Math.min(i + 1, suggestions.length - 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setIndex((i) => Math.max(i - 1, 0))
          } else if (e.key === 'Enter' || (e.key === 'Tab' && value !== '')) {
            e.preventDefault()
            const picked = open && query !== '' ? suggestions[index] : undefined
            add(picked !== undefined && picked.toLowerCase().startsWith(query) ? picked : value)
          } else if (e.key === 'Backspace' && value === '') {
            onBackspaceEmpty?.()
          } else if (e.key === 'Escape') {
            setValue('')
            ref.current?.blur()
            onEscape?.()
          }
        }}
      />
      {open && suggestions.length > 0 && (
        <span className="suggestions" role="listbox">
          {suggestions.map((t, i) => (
            <span
              key={t}
              role="option"
              aria-selected={i === index}
              className={`suggestion${i === index ? ' is-selected' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault()
                add(t)
              }}
              onMouseEnter={() => setIndex(i)}
            >
              {t}
            </span>
          ))}
        </span>
      )}
    </span>
  )
}

export function TagBar({ note }: { note: NoteMeta }) {
  const remove = (tag: string) => void setNoteTags(note.id, note.tags.filter((t) => t !== tag))
  return (
    <div className="tag-bar">
      {note.tags.map((t) => (
        <span key={t} className="tag-chip">
          <span className="tag-chip-label">{t}</span>
          <button type="button" className="tag-chip-remove" aria-label={`Remove tag ${t}`} onClick={() => remove(t)}>
            <X size={12} />
          </button>
        </span>
      ))}
      <TagInput
        exclude={note.tags}
        placeholder={note.tags.length === 0 ? 'Add tags' : 'Add tag'}
        onAdd={(t) => void setNoteTags(note.id, [...note.tags, t])}
        onBackspaceEmpty={() => {
          const last = note.tags.at(-1)
          if (last !== undefined) remove(last)
        }}
      />
    </div>
  )
}
