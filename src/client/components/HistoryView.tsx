import { diffLines, diffWordsWithSpace } from 'diff'
import { RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { restoreVersion } from '../actions'
import { trpc, type RouterOutputs } from '../api'
import { useNotes, workspace } from '../state'
import type { NoteId } from '../../shared'

type Entry = RouterOutputs['history']['list'][number]

const kindLabel: Record<Entry['kind'], string> = {
  created: 'Created',
  edited: 'Edited',
  renamed: 'Renamed',
  tagged: 'Tags changed',
  restored: 'Restored a version',
  external: 'Changed outside the app',
  linksUpdated: 'Links updated',
  untrashed: 'Restored from trash',
}

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

const useVersion = (noteId: NoteId, seq: number | undefined) => {
  const [content, setContent] = useState<{ seq: number; text: string } | undefined>()
  useEffect(() => {
    if (seq === undefined) return
    let cancelled = false
    void trpc.history.version.query({ vaultId: workspace().vaultId, id: noteId, seq }).then((v) => {
      if (!cancelled && v.kind === 'found') setContent({ seq, text: v.content })
    })
    return () => {
      cancelled = true
    }
  }, [noteId, seq])
  return content !== undefined && content.seq === seq ? content.text : undefined
}

function Diff({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => {
    // Word-level diffs read better for prose; fall back to lines for big changes.
    const big = before.length + after.length > 60000
    return big ? diffLines(before, after) : diffWordsWithSpace(before, after)
  }, [before, after])
  if (before === after) return <p className="history-note">The text did not change in this version.</p>
  return (
    <pre className="history-diff">
      {parts.map((p, i) => (
        <span key={i} className={p.added ? 'diff-added' : p.removed ? 'diff-removed' : undefined}>
          {p.value}
        </span>
      ))}
    </pre>
  )
}

export function HistoryView({ noteId }: { noteId: NoteId }) {
  const note = useNotes((s) => s.notes[noteId])
  const [entries, setEntries] = useState<ReadonlyArray<Entry> | undefined>()
  const [selected, setSelected] = useState<number | undefined>()
  const [mode, setMode] = useState<'changes' | 'text'>('changes')

  useEffect(() => {
    void trpc.history.list.query({ vaultId: workspace().vaultId, id: noteId }).then((list) => {
      setEntries(list)
      setSelected((s) => s ?? list[0]?.seq)
    })
  }, [noteId, note?.modified])

  const index = entries?.findIndex((e) => e.seq === selected) ?? -1
  const entry = entries?.[index]
  const previous = entries?.[index + 1]
  const text = useVersion(noteId, entry?.seq)
  const previousText = useVersion(noteId, previous?.seq)

  const days = useMemo(() => {
    const groups: { day: string; items: Entry[] }[] = []
    for (const e of entries ?? []) {
      const day = dayFormat.format(e.ts)
      const last = groups.at(-1)
      if (last?.day === day) last.items.push(e)
      else groups.push({ day, items: [e] })
    }
    return groups
  }, [entries])

  return (
    <div className="history-view">
      <aside className="history-list" aria-label="Versions">
        <div className="history-list-header">
          <h2>{note?.title ?? 'Version history'}</h2>
          <p>{entries === undefined ? 'Loading…' : `${entries.length} versions. Restoring adds a new version; nothing is removed.`}</p>
        </div>
        {days.map((g) => (
          <div key={g.day} className="history-day">
            <div className="history-day-label">{g.day}</div>
            {g.items.map((e) => (
              <button
                type="button"
                key={e.seq}
                className={`history-entry${e.seq === selected ? ' is-selected' : ''}`}
                onClick={() => setSelected(e.seq)}
              >
                <span className="history-time">{timeFormat.format(e.ts)}</span>
                <span className="history-kind">{kindLabel[e.kind]}</span>
                <span className="history-size">{e.size.toLocaleString()} chars</span>
              </button>
            ))}
          </div>
        ))}
      </aside>
      <section className="history-detail">
        {entry !== undefined && (
          <>
            <div className="history-toolbar">
              <div className="segmented" role="tablist">
                <button type="button" role="tab" aria-selected={mode === 'changes'} className={mode === 'changes' ? 'is-active' : ''} onClick={() => setMode('changes')}>
                  Changes
                </button>
                <button type="button" role="tab" aria-selected={mode === 'text'} className={mode === 'text' ? 'is-active' : ''} onClick={() => setMode('text')}>
                  Full text
                </button>
              </div>
              <span className="history-meta">
                {entry.title}
                {entry.tags.length > 0 ? ` · ${entry.tags.join(', ')}` : ''}
              </span>
              <button type="button" className="button mod-cta" disabled={index === 0} onClick={() => void restoreVersion(noteId, entry.seq)}>
                <RotateCcw size={14} /> Restore this version
              </button>
            </div>
            {text === undefined ? (
              <div className="reading-skeleton" aria-busy />
            ) : mode === 'text' ? (
              <pre className="history-diff">{text}</pre>
            ) : previous === undefined ? (
              <Diff before="" after={text} />
            ) : previousText === undefined ? (
              <div className="reading-skeleton" aria-busy />
            ) : (
              <Diff before={previousText} after={text} />
            )}
          </>
        )}
      </section>
    </div>
  )
}
