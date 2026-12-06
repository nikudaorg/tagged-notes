/**
 * Toggle items: a list item whose text starts with `[>]` (closed) or `[v]` (open). Its title is the item's
 * first paragraph, and everything nested under the item is what opening and closing shows and hides.
 * The state lives in the note, so a toggle stays the way you left it in every view.
 */
export type ToggleState = 'open' | 'closed'

const markerChars = { open: 'v', closed: '>' } as const satisfies Record<ToggleState, string>

/** `[>]` or `[v]`, followed by whitespace or the end of the text. */
const markerPattern = /^\[([>v])\](?=\s|$)/

export const toggleMarkerLength = 3

/** The toggle state if `text` (an item's text, from its first character) starts with a toggle marker. */
export const parseToggleMarker = (text: string): ToggleState | undefined => {
  const m = markerPattern.exec(text)
  if (m === null) return undefined
  return m[1] === markerChars.open ? 'open' : 'closed'
}

export const toggleMarker = (state: ToggleState) => `[${markerChars[state]}]`

export const flippedToggle = (state: ToggleState): ToggleState => (state === 'open' ? 'closed' : 'open')

/** Quote prefixes and indentation, a list marker, then the toggle marker. */
const toggleLinePattern = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)(\[[>v]\])(?=\s|$)/

/** Opens or closes the toggle item that starts on this source line; `undefined` if the line starts none. */
export const flipToggleLine = (line: string): string | undefined => {
  const m = toggleLinePattern.exec(line)
  const prefix = m?.[1]
  const state = parseToggleMarker(m?.[2] ?? '')
  if (prefix === undefined || state === undefined) return undefined
  return prefix + toggleMarker(flippedToggle(state)) + line.slice(prefix.length + toggleMarkerLength)
}
