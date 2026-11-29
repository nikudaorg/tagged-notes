import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import { hostOf } from './livePreview'

const insertLink = (view: EditorView, title: string, from: number, to: number) => {
  const closing = view.state.sliceDoc(to, to + 2) === ']]' ? 2 : 0
  view.dispatch({
    changes: { from, to: to + closing, insert: `${title}]]` },
    selection: { anchor: from + title.length + 2 },
  })
}

/** `[[` opens a picker over all note titles; picking an unknown name creates the note. */
export const wikilinkCompletion = (ctx: CompletionContext): CompletionResult | null => {
  const match = ctx.matchBefore(/\[\[[^\[\]|#\n]*$/)
  if (match === null) return null
  const host = hostOf(ctx.state)
  const query = match.text.slice(2).trim()
  const lower = query.toLowerCase()
  const rank = (title: string) => {
    const t = title.toLowerCase()
    if (t === lower) return 0
    if (t.startsWith(lower)) return 1
    if (t.split(/[\s\-_]+/).some((w) => w.startsWith(lower))) return 2
    return t.includes(lower) ? 3 : undefined
  }
  // Titles come most recently edited first; ranking keeps that order within each rank.
  const matches = host
    .noteTitles()
    .flatMap((title) => {
      const r = query === '' ? 1 : rank(title)
      return r === undefined ? [] : [{ title, r }]
    })
    .sort((a, b) => a.r - b.r)
    .slice(0, 50)
  const options: Completion[] = matches.map(({ title }) => ({
    label: title,
    apply: (view, _c, from, to) => insertLink(view, title, from, to),
  }))
  const exists = matches.some((m) => m.r === 0)
  if (query !== '' && !exists && !/[\[\]|#^]/.test(query)) {
    options.push({
      label: query,
      detail: 'Create note',
      apply: (view, _c, from, to) => {
        insertLink(view, query, from, to)
        void host.createLinkedNote(query)
      },
    })
  }
  return { from: match.from + 2, options, filter: false }
}
