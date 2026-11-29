/** Matches `[[target]]`, `[[target|alias]]`, `[[target#heading]]`. Group 1 is the target, group 2 the alias. */
export const wikilinkPattern = /\[\[([^\[\]|#\n]+)(?:#[^\[\]|\n]*)?(?:\|([^\[\]\n]*))?\]\]/g

export const wikilinkTargets = (body: string): string[] =>
  [...body.matchAll(wikilinkPattern)].map((m) => (m[1] ?? '').trim())

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Rewrites links pointing to `from` so they point to `to`, keeping heading suffixes and aliases. */
export const renameWikilinks = (body: string, from: string, to: string): string => {
  const pattern = new RegExp(`\\[\\[\\s*${escapeRegExp(from)}\\s*((?:#[^\\[\\]|\\n]*)?(?:\\|[^\\[\\]\\n]*)?)\\]\\]`, 'gi')
  return body.replace(pattern, (_m, suffix: string) => `[[${to}${suffix}]]`)
}

export const pageBreakPattern = /^\\pagebreak\s*$/
