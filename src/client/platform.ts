export const isMac = /Mac|iPhone|iPad/.test(navigator.platform)

/** Cmd on macOS, Ctrl elsewhere. */
export const modKey = (e: { metaKey: boolean; ctrlKey: boolean }) => (isMac ? e.metaKey : e.ctrlKey)

export const modLabel = isMac ? '⌘' : 'Ctrl+'
export const altLabel = isMac ? '⌥' : 'Alt+'
export const shiftLabel = isMac ? '⇧' : 'Shift+'

/** Readable shortcut such as `⌘⇧F` or `Ctrl+Shift+F` from a spec like `Mod-Shift-f`. */
export const formatKeys = (spec: string) =>
  spec
    .split('-')
    .map((part) => {
      if (part === 'Mod') return modLabel
      if (part === 'Ctrl') return isMac ? '⌃' : 'Ctrl+'
      if (part === 'Alt') return altLabel
      if (part === 'Shift') return shiftLabel
      if (part === 'Tab') return 'Tab'
      return part.length === 1 ? part.toUpperCase() : part
    })
    .join('')

/** Matches a keydown against a spec such as `Mod-Shift-f`, `Ctrl-Tab` or `Alt-ArrowLeft`. */
export const matchKeys = (e: KeyboardEvent, spec: string) => {
  const parts = spec.split('-')
  const key = parts[parts.length - 1] ?? ''
  const wants = new Set(parts.slice(0, -1))
  const mod = wants.has('Mod')
  const ctrl = wants.has('Ctrl') || (mod && !isMac)
  const meta = mod && isMac
  if (e.ctrlKey !== ctrl || e.metaKey !== meta) return false
  if (e.altKey !== wants.has('Alt') || e.shiftKey !== wants.has('Shift')) return false
  if (key.length === 1) {
    // Use the physical key for letters and digits so Option/Shift combinations still match.
    const punctuation: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', ',': 'Comma', '`': 'Backquote', '.': 'Period', '/': 'Slash' }
    const code = /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : /\d/.test(key) ? `Digit${key}` : punctuation[key]
    return code !== undefined ? e.code === code : e.key === key
  }
  return e.key === key
}
