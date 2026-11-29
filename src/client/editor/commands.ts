import { EditorSelection, type StateCommand } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { hostOf } from './livePreview'

/** Wraps each selection in `marker`, or unwraps it when already wrapped. */
export const toggleWrap = (marker: string): StateCommand => ({ state, dispatch }) => {
  const n = marker.length
  const tr = state.changeByRange((range) => {
    const before = state.sliceDoc(range.from - n, range.from)
    const after = state.sliceDoc(range.to, range.to + n)
    if (before === marker && after === marker) {
      return {
        changes: [{ from: range.from - n, to: range.from }, { from: range.to, to: range.to + n }],
        range: EditorSelection.range(range.from - n, range.to - n),
      }
    }
    const text = state.sliceDoc(range.from, range.to)
    if (text.startsWith(marker) && text.endsWith(marker) && text.length >= 2 * n) {
      return {
        changes: { from: range.from, to: range.to, insert: text.slice(n, -n) },
        range: EditorSelection.range(range.from, range.to - 2 * n),
      }
    }
    return {
      changes: [{ from: range.from, insert: marker }, { from: range.to, insert: marker }],
      range: EditorSelection.range(range.from + n, range.to + n),
    }
  })
  dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'input' }))
  return true
}

/** Mod-L: plain line → `- [ ]`, unchecked → checked, checked → unchecked. */
export const toggleChecklist: StateCommand = ({ state, dispatch }) => {
  const lines = new Set<number>()
  for (const r of state.selection.ranges) {
    for (let l = state.doc.lineAt(r.from).number; l <= state.doc.lineAt(r.to).number; l++) lines.add(l)
  }
  const changes = [...lines].map((n) => {
    const line = state.doc.line(n)
    const m = /^(\s*)(?:([-*+]) )?(\[([ xX])\] )?/.exec(line.text)
    const indent = m?.[1] ?? ''
    const box = m?.[3]
    if (box !== undefined) {
      const at = line.from + indent.length + (m?.[2] !== undefined ? 2 : 0) + 1
      return { from: at, to: at + 1, insert: m?.[4] === ' ' ? 'x' : ' ' }
    }
    const listLen = m?.[2] !== undefined ? 2 : 0
    return { from: line.from + indent.length, to: line.from + indent.length + listLen, insert: '- [ ] ' }
  })
  dispatch(state.update({ changes, userEvent: 'input' }))
  return true
}

/** Mod-K: wraps the selection in a markdown link and puts the cursor in the URL. */
export const insertMarkdownLink: StateCommand = ({ state, dispatch }) => {
  const tr = state.changeByRange((range) => {
    const text = state.sliceDoc(range.from, range.to)
    const insert = `[${text}]()`
    const cursor = text === '' ? range.from + 1 : range.from + text.length + 3
    return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(cursor) }
  })
  dispatch(state.update(tr, { userEvent: 'input' }))
  return true
}

/** Alt-Enter: follows the `[[link]]` under the cursor. */
export const followLinkAtCursor = (view: EditorView) => {
  const { state } = view
  const pos = state.selection.main.head
  const line = state.doc.lineAt(pos)
  for (const m of line.text.matchAll(/\[\[([^\[\]|#\n]+)[^\[\]\n]*\]\]/g)) {
    const from = line.from + (m.index ?? 0)
    if (pos >= from && pos <= from + m[0].length) {
      hostOf(state).openLink((m[1] ?? '').trim(), 'current')
      return true
    }
  }
  return false
}

const isMedia = (mime: string, name: string) =>
  /^(image|video|audio)\//.test(mime) || /\.(png|jpe?g|gif|webp|svg|avif|mp4|webm|mov|mp3|wav|ogg|m4a|flac|pdf)$/i.test(name)

/** Uploads files to the vault's attachment store and inserts links to them at `pos`. */
export const insertAttachments = async (view: EditorView, files: ReadonlyArray<File>, pos: number) => {
  const host = hostOf(view.state)
  const uploaded = await host.upload(files)
  const text = uploaded
    .map((f) => `${isMedia(f.mime, f.name) ? '!' : ''}[${f.name.replace(/[\[\]]/g, '')}](${encodeURI(f.relPath)})`)
    .join('\n')
  const at = Math.min(pos, view.state.doc.length)
  view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: 'input' })
}
