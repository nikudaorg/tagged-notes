import { Tag, tags as t } from '@lezer/highlight'
import type { BlockContext, InlineContext, Line, MarkdownConfig } from '@lezer/markdown'

/** Lezer markdown extensions for the Obsidian flavoured bits: [[links]], $math$, ==highlights== and [^footnotes]. */

const Punctuation = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\p{P}\p{S}]/u

/** Own tag so `==highlight==` does not inherit emphasis (italic) styling. */
export const highlightTag = Tag.define()

const HighlightDelim = { resolve: 'Highlight', mark: 'HighlightMark' }

export const obsidianMarkdown: MarkdownConfig = {
  defineNodes: [
    { name: 'Wikilink', style: t.link },
    { name: 'WikilinkMark', style: t.processingInstruction },
    { name: 'InlineMath', style: t.special(t.content) },
    { name: 'InlineMathMark', style: t.processingInstruction },
    { name: 'BlockMath', block: true, style: t.special(t.content) },
    { name: 'BlockMathMark', style: t.processingInstruction },
    { name: 'Highlight', style: highlightTag },
    { name: 'HighlightMark', style: t.processingInstruction },
    { name: 'FootnoteRef', style: t.labelName },
  ],
  parseInline: [
    {
      name: 'Wikilink',
      before: 'Link',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 91 /* [ */ || cx.char(pos + 1) !== 91) return -1
        const rest = cx.slice(pos + 2, cx.end)
        const close = rest.indexOf(']]')
        if (close <= 0) return -1
        const inner = rest.slice(0, close)
        if (inner.includes('\n') || inner.includes('[')) return -1
        const end = pos + 2 + close + 2
        return cx.addElement(cx.elt('Wikilink', pos, end, [cx.elt('WikilinkMark', pos, pos + 2), cx.elt('WikilinkMark', end - 2, end)]))
      },
    },
    {
      name: 'FootnoteRef',
      before: 'Link',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 91 || cx.char(pos + 1) !== 94 /* ^ */) return -1
        const rest = cx.slice(pos + 2, Math.min(cx.end, pos + 80))
        const m = /^[^\]\s]+\]/.exec(rest)
        if (m === null) return -1
        // `[^1]:` at the start of a line is a definition, not a reference.
        if (cx.char(pos + 2 + m[0].length) === 58 /* : */) return -1
        return cx.addElement(cx.elt('FootnoteRef', pos, pos + 2 + m[0].length))
      },
    },
    {
      name: 'InlineMath',
      before: 'Escape',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 36 /* $ */) return -1
        const display = cx.char(pos + 1) === 36
        const width = display ? 2 : 1
        const start = pos + width
        const first = cx.char(start)
        if (!display && (first === 32 || first === 9 || first === -1)) return -1
        const text = cx.slice(start, cx.end)
        let i = 0
        for (;;) {
          i = text.indexOf(display ? '$$' : '$', i)
          if (i === -1) return -1
          const before = text[i - 1] ?? ''
          if (before === '\\' || (!display && /\s/.test(before))) {
            i++
            continue
          }
          break
        }
        if (i === 0) return -1
        if (!display && /\d/.test(text[i + 1] ?? '')) return -1
        const end = start + i + width
        return cx.addElement(cx.elt('InlineMath', pos, end, [cx.elt('InlineMathMark', pos, start), cx.elt('InlineMathMark', end - width, end)]))
      },
    },
    {
      name: 'Highlight',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 61 /* = */ || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1
        const before = cx.slice(pos - 1, pos)
        const after = cx.slice(pos + 2, pos + 3)
        const sBefore = /\s|^$/.test(before)
        const sAfter = /\s|^$/.test(after)
        const pBefore = Punctuation.test(before)
        const pAfter = Punctuation.test(after)
        return cx.addDelimiter(
          HighlightDelim,
          pos,
          pos + 2,
          !sAfter && (!pAfter || sBefore || pBefore),
          !sBefore && (!pBefore || sAfter || pAfter),
        )
      },
      after: 'Emphasis',
    },
  ],
  parseBlock: [
    {
      name: 'BlockMath',
      before: 'FencedCode',
      parse(cx: BlockContext, line: Line) {
        if (!line.text.slice(line.pos).startsWith('$$')) return false
        const from = cx.lineStart + line.pos
        const firstRest = line.text.slice(line.pos + 2)
        const marks = [cx.elt('BlockMathMark', from, from + 2)]
        if (firstRest.trimEnd().endsWith('$$') && firstRest.trim().length >= 2) {
          const endMark = cx.lineStart + line.text.trimEnd().length
          marks.push(cx.elt('BlockMathMark', endMark - 2, endMark))
          cx.nextLine()
          cx.addElement(cx.elt('BlockMath', from, endMark, marks))
          return true
        }
        while (cx.nextLine()) {
          const trimmed = line.text.trimEnd()
          if (trimmed.endsWith('$$')) {
            const endMark = cx.lineStart + trimmed.length
            marks.push(cx.elt('BlockMathMark', endMark - 2, endMark))
            cx.nextLine()
            break
          }
        }
        cx.addElement(cx.elt('BlockMath', from, cx.prevLineEnd(), marks))
        return true
      },
    },
  ],
}
