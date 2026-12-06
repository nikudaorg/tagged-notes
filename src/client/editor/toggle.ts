import { syntaxTree } from '@codemirror/language'
import { EditorSelection, EditorState, type SelectionRange, type Text } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { flippedToggle, parseToggleMarker, toggleMarker, toggleMarkerLength, type ToggleState } from '../markdown'

/** A toggle item (see `markdown/toggle.ts`) as it sits in the editor's syntax tree. */
export type ToggleItem = {
  readonly state: ToggleState
  readonly listMark: SyntaxNode
  /** Where `[>]` or `[v]` starts. */
  readonly markerFrom: number
  /** End of the title, the item's first paragraph. */
  readonly titleTo: number
  /** End of the item: the nested content is `titleTo` to `to`, empty when nothing is nested. */
  readonly to: number
}

export const toggleItemOf = (doc: Text, item: SyntaxNode): ToggleItem | undefined => {
  const listMark = item.getChild('ListMark')
  const title = listMark?.nextSibling
  if (listMark === null || title?.name !== 'Paragraph' || doc.lineAt(title.from).number !== doc.lineAt(listMark.from).number) return undefined
  const state = parseToggleMarker(doc.sliceString(title.from, Math.min(title.to + 1, title.from + toggleMarkerLength + 1)))
  if (state === undefined) return undefined
  return { state, listMark, markerFrom: title.from, titleTo: title.to, to: item.to }
}

/**
 * Whether a closed toggle's nested content is out of sight. A selection reaching into it keeps it in sight,
 * so that, for example, a search match inside a closed toggle shows.
 */
export const toggleContentHidden = (toggle: ToggleItem, ranges: ReadonlyArray<SelectionRange>) =>
  toggle.state === 'closed' && toggle.titleTo < toggle.to && !ranges.some((r) => r.to > toggle.titleTo && r.from <= toggle.to)

/**
 * Hidden content ends on its toggle's title line, so the end of that line (End, a click past the title,
 * Left from the next line) is the end of the hidden content. A cursor arriving there goes to the end of the
 * title instead, so typing never lands in content you can't see.
 */
export const keepCursorOutOfHiddenToggles = EditorState.transactionFilter.of((tr) => {
  if (tr.docChanged || tr.selection === undefined) return tr
  const { startState } = tr
  const hiddenTitleEndingAt = (pos: number) => {
    let titleTo: number | undefined
    for (let node = syntaxTree(startState).resolveInner(pos, -1); node.parent !== null; node = node.parent) {
      if (node.name !== 'ListItem' || node.to !== pos) continue
      const toggle = toggleItemOf(startState.doc, node)
      if (toggle !== undefined && toggleContentHidden(toggle, startState.selection.ranges)) titleTo = toggle.titleTo
    }
    return titleTo
  }
  const ranges = tr.selection.ranges.map((r) => {
    const titleTo = r.empty ? hiddenTitleEndingAt(r.head) : undefined
    return titleTo === undefined ? r : EditorSelection.cursor(titleTo)
  })
  if (ranges.every((r, i) => r === tr.selection?.ranges[i])) return tr
  return [tr, { selection: EditorSelection.create(ranges, tr.selection.mainIndex) }]
})

/** The toggle item whose list marker is on the line at `pos`. */
export const toggleItemOnLine = (state: EditorState, pos: number): ToggleItem | undefined => {
  const line = state.doc.lineAt(pos)
  const markAt = line.from + (/^(?:[ \t]*>)*[ \t]*/.exec(line.text)?.[0].length ?? 0)
  const item = syntaxTree(state).resolveInner(markAt, 1).parent
  return item?.name === 'ListItem' ? toggleItemOf(state.doc, item) : undefined
}

/** The change that opens a closed toggle or closes an open one. */
export const flipToggle = (toggle: Pick<ToggleItem, 'state' | 'markerFrom'>) => ({
  from: toggle.markerFrom,
  to: toggle.markerFrom + toggleMarkerLength,
  insert: toggleMarker(flippedToggle(toggle.state)),
})
