import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/common'
import katex from 'katex'
import markdownIt, { type MarkdownIt, type StateBlock, type StateCore, type StateInline } from 'markdown-it'
import footnote from 'markdown-it-footnote'
import mark from 'markdown-it-mark'
import { vaultFilePrefix } from '../api'
import { pageBreakPattern } from '../../shared'
import { parseToggleMarker, toggleMarkerLength } from './toggle'

/** How the renderer reaches the outside world: vault files and other notes. */
export type RenderContext = {
  /** URL for a vault-relative path, such as an attachment. */
  readonly fileUrl: (relPath: string) => string
  /** Whether a `[[link]]` target exists, to style unresolved links. */
  readonly linkExists: (target: string) => boolean
}

export const imageExtensions = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i
export const videoExtensions = /\.(mp4|webm|mov|m4v|ogv)$/i
export const audioExtensions = /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i
export const pdfExtension = /\.pdf$/i

const isExternal = (url: string) => /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//') || url.startsWith('#')

export const renderMath = (tex: string, displayMode: boolean) =>
  katex.renderToString(tex, { displayMode, throwOnError: false, output: 'htmlAndMathml', trust: false, strict: 'ignore' })

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const mathInline = (state: StateInline, silent: boolean) => {
  const src = state.src
  if (src[state.pos] !== '$') return false
  const display = src[state.pos + 1] === '$'
  const width = display ? 2 : 1
  const start = state.pos + width
  if (!display && /\s|^$/.test(src[start] ?? '')) return false
  let end = start
  for (;;) {
    end = src.indexOf(display ? '$$' : '$', end)
    if (end === -1) return false
    if (src[end - 1] === '\\' || (!display && /\s/.test(src[end - 1] ?? ''))) {
      end++
      continue
    }
    break
  }
  if (end === start) return false
  if (!display && /\d/.test(src[end + 1] ?? '')) return false
  if (!silent) {
    const token = state.push('math_inline', 'math', 0)
    token.content = src.slice(start, end)
    token.markup = display ? '$$' : '$'
  }
  state.pos = end + width
  return true
}

const lineText = (state: StateBlock, line: number) =>
  state.src.slice(state.bMarks[line]! + state.tShift[line]!, state.eMarks[line]!)

const mathBlock = (state: StateBlock, startLine: number, endLine: number, silent: boolean) => {
  const first = lineText(state, startLine)
  if (!first.startsWith('$$')) return false
  const rest = first.slice(2)
  const lines: string[] = []
  let last = startLine
  if (rest.trimEnd().endsWith('$$') && rest.trim().length >= 2) {
    lines.push(rest.trimEnd().slice(0, -2))
  } else {
    lines.push(rest)
    let closed = false
    for (let line = startLine + 1; line < endLine; line++) {
      const text = lineText(state, line)
      if (text.trimEnd().endsWith('$$')) {
        lines.push(text.trimEnd().slice(0, -2))
        last = line
        closed = true
        break
      }
      lines.push(text)
    }
    if (!closed) return false
  }
  if (silent) return true
  state.line = last + 1
  const token = state.push('math_block', 'math', 0)
  token.block = true
  token.content = lines.join('\n').trim()
  token.map = [startLine, state.line]
  return true
}

const pageBreak = (state: StateBlock, startLine: number, _endLine: number, silent: boolean) => {
  if (!pageBreakPattern.test(lineText(state, startLine))) return false
  if (silent) return true
  state.line = startLine + 1
  const token = state.push('page_break', 'div', 0)
  token.map = [startLine, state.line]
  return true
}

const wikilink = (state: StateInline, silent: boolean) => {
  const src = state.src
  const embed = src[state.pos] === '!'
  const open = state.pos + (embed ? 1 : 0)
  if (src[open] !== '[' || src[open + 1] !== '[') return false
  const close = src.indexOf(']]', open + 2)
  if (close === -1) return false
  const inner = src.slice(open + 2, close)
  if (inner.includes('\n') || inner.includes('[')) return false
  if (!silent) {
    const [targetPart = '', alias] = inner.split('|')
    const token = state.push(embed ? 'wikilink_embed' : 'wikilink', 'a', 0)
    token.meta = { target: targetPart.split('#')[0]?.trim() ?? '', heading: targetPart.split('#')[1], alias }
    token.content = inner
  }
  state.pos = close + 2
  return true
}

const calloutPattern = /^\[!([\w-]+)\]([+-]?)[ \t]*(.*)$/

/** Turns `> [!note] Title` blockquotes into callouts, the way Obsidian does. */
const callouts = (state: StateCore) => {
  const tokens = state.tokens
  for (let i = 0; i < tokens.length; i++) {
    const open = tokens[i]
    if (open?.type !== 'blockquote_open') continue
    const inline = tokens[i + 2]
    if (tokens[i + 1]?.type !== 'paragraph_open' || inline?.type !== 'inline') continue
    const [firstLine = '', ...rest] = inline.content.split('\n')
    const m = calloutPattern.exec(firstLine)
    if (m === null) continue
    const type = (m[1] ?? 'note').toLowerCase()
    const title = m[3] !== undefined && m[3] !== '' ? m[3] : type.charAt(0).toUpperCase() + type.slice(1)
    open.attrJoin('class', `callout callout-${type}`)
    open.attrSet('data-callout', type)
    const titleToken = new state.Token('html_block', '', 0)
    titleToken.content = `<div class="callout-title">${escapeHtml(title)}</div>`
    inline.content = rest.join('\n')
    tokens.splice(i + 1, 0, titleToken)
    if (inline.content.trim() === '') {
      // A callout with only a title: drop the now-empty paragraph.
      const pOpen = i + 2
      tokens.splice(pOpen, 3)
    }
  }
}

/**
 * `- [>] Title` and `- [v] Title` list items become `<details>` whose summary is the title and whose body
 * is everything nested under the item. `data-line` is the item's source line, for opening and closing.
 */
const toggleItems = (state: StateCore) => {
  const tokens = state.tokens
  // Backwards, so the tokens inserted for an item never shift the indices still to be visited.
  for (let i = tokens.length - 1; i >= 0; i--) {
    const item = tokens[i]
    const pOpen = tokens[i + 1]
    const inline = tokens[i + 2]
    const pClose = tokens[i + 3]
    if (item?.type !== 'list_item_open' || pOpen?.type !== 'paragraph_open' || inline?.type !== 'inline' || pClose?.type !== 'paragraph_close') continue
    const toggle = parseToggleMarker(inline.content)
    const first = inline.children?.[0]
    if (toggle === undefined || first?.type !== 'text') continue
    first.content = first.content.slice(toggleMarkerLength).replace(/^[ \t]/, '')
    let close = i + 4
    while (close < tokens.length && !(tokens[close]?.type === 'list_item_close' && tokens[close]?.level === item.level)) close++
    const empty = close === i + 4
    const html = (content: string) => Object.assign(new state.Token('html_block', '', 0), { content })
    // The title paragraph renders as the summary itself, without a <p>.
    pOpen.hidden = true
    pClose.hidden = true
    item.attrJoin('class', 'toggle-item')
    tokens.splice(close, 0, html('</div></details>'))
    tokens.splice(i + 4, 0, html('</summary><div class="toggle-body">'))
    tokens.splice(
      i + 1,
      0,
      html(`<details class="toggle-block${empty ? ' is-empty' : ''}" data-line="${item.map?.[0] ?? -1}"${toggle === 'open' ? ' open' : ''}><summary class="toggle-title">`),
    )
  }
}

/** `- [ ]` and `- [x]` list items become checkboxes that remember their source line. */
const taskLists = (state: StateCore) => {
  const tokens = state.tokens
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i]
    if (inline?.type !== 'inline' || tokens[i - 1]?.type !== 'paragraph_open' || tokens[i - 2]?.type !== 'list_item_open') continue
    const m = /^\[([ xX])\][ \t]/.exec(inline.content)
    if (m === null) continue
    const first = inline.children?.[0]
    if (first?.type !== 'text') continue
    first.content = first.content.replace(/^\[[ xX]\][ \t]/, '')
    const checked = m[1] !== ' '
    const box = new state.Token('html_inline', '', 0)
    const line = tokens[i - 2]?.map?.[0] ?? -1
    box.content = `<input type="checkbox" class="task-checkbox" data-line="${line}"${checked ? ' checked' : ''}>`
    inline.children?.unshift(box)
    tokens[i - 2]?.attrJoin('class', `task-list-item${checked ? ' is-checked' : ''}`)
  }
}

const createMarkdown = (ctx: RenderContext) => {
  const md: MarkdownIt = markdownIt({
    html: true,
    linkify: true,
    breaks: true,
    highlight: (code, lang) => {
      if (lang !== '' && hljs.getLanguage(lang) !== undefined) {
        return `<pre class="hljs"><code class="language-${escapeHtml(lang)}">${hljs.highlight(code, { language: lang, ignoreIllegals: true }).value}</code></pre>`
      }
      return `<pre class="hljs"><code>${escapeHtml(code)}</code></pre>`
    },
  })
    .use(footnote)
    .use(mark)

  md.inline.ruler.before('escape', 'math_inline', mathInline)
  md.inline.ruler.before('link', 'wikilink', wikilink)
  md.inline.ruler.before('image', 'wikilink_embed', wikilink)
  md.block.ruler.before('fence', 'math_block', mathBlock, { alt: ['paragraph', 'reference', 'blockquote', 'list'] })
  md.block.ruler.before('hr', 'page_break', pageBreak, { alt: ['paragraph'] })
  md.core.ruler.after('block', 'callouts', callouts)
  md.core.ruler.push('toggle_items', toggleItems)
  md.core.ruler.push('task_lists', taskLists)

  md.renderer.rules.math_inline = (tokens, i) => renderMath(tokens[i]?.content ?? '', tokens[i]?.markup === '$$')
  md.renderer.rules.math_block = (tokens, i) => `<div class="math-block">${renderMath(tokens[i]?.content ?? '', true)}</div>`
  md.renderer.rules.page_break = () => '<div class="page-break" aria-label="Page break"></div>'

  const embedFor = (url: string, name: string) => {
    if (imageExtensions.test(name)) return `<img src="${escapeHtml(url)}" alt="${escapeHtml(name)}">`
    if (videoExtensions.test(name)) return `<video src="${escapeHtml(url)}" controls></video>`
    if (audioExtensions.test(name)) return `<audio src="${escapeHtml(url)}" controls></audio>`
    if (pdfExtension.test(name)) return `<iframe class="pdf-embed" src="${escapeHtml(url)}"></iframe>`
    return undefined
  }

  md.renderer.rules.wikilink = (tokens, i) => {
    const meta = tokens[i]?.meta as { target: string; heading: string | undefined; alias: string | undefined }
    const text = meta.alias ?? (meta.heading !== undefined ? `${meta.target} › ${meta.heading}` : meta.target)
    const unresolved = ctx.linkExists(meta.target) ? '' : ' is-unresolved'
    return `<a class="internal-link${unresolved}" data-target="${escapeHtml(meta.target)}" href="#">${escapeHtml(text)}</a>`
  }
  md.renderer.rules.wikilink_embed = (tokens, i) => {
    const meta = tokens[i]?.meta as { target: string; alias: string | undefined }
    const embedded = embedFor(ctx.fileUrl(meta.target), meta.target)
    if (embedded !== undefined) return embedded
    return `<a class="internal-link embed-link" data-target="${escapeHtml(meta.target)}" href="#">${escapeHtml(meta.alias ?? meta.target)}</a>`
  }

  const defaultImage = md.renderer.rules.image
  md.renderer.rules.image = (tokens, i, options, env, self) => {
    const token = tokens[i]
    const src = String(token?.attrGet('src') ?? '')
    if (token !== undefined && !isExternal(src)) {
      const rel = decodeURI(src)
      const media = embedFor(ctx.fileUrl(rel), rel)
      if (media !== undefined && !imageExtensions.test(rel)) return media
      token.attrSet('src', ctx.fileUrl(rel))
      if (media === undefined) {
        const name = token.content || rel.split('/').pop() || rel
        return `<a class="attachment-link" href="${escapeHtml(ctx.fileUrl(rel))}" target="_blank" rel="noopener">${escapeHtml(name)}</a>`
      }
    }
    return defaultImage ? defaultImage(tokens, i, options, env, self) : self.renderToken(tokens, i, options)
  }

  md.renderer.rules.link_open = (tokens, i, options, _env, self) => {
    const token = tokens[i]
    const href = String(token?.attrGet('href') ?? '')
    if (token !== undefined && !href.startsWith('#')) {
      if (!isExternal(href)) token.attrSet('href', ctx.fileUrl(decodeURI(href)))
      token.attrSet('target', '_blank')
      token.attrSet('rel', 'noopener noreferrer')
      token.attrJoin('class', isExternal(href) ? 'external-link' : 'attachment-link')
    }
    return self.renderToken(tokens, i, options)
  }

  return md
}

DOMPurify.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'iframe' && node instanceof Element && !(node.getAttribute('src') ?? '').startsWith(vaultFilePrefix)) {
    node.remove()
  }
})

export const createRenderer = (ctx: RenderContext) => {
  const md = createMarkdown(ctx)
  return (source: string) =>
    DOMPurify.sanitize(md.render(source), {
      ADD_TAGS: ['iframe'],
      ADD_ATTR: ['target', 'data-target', 'data-line', 'data-callout', 'checked'],
      FORBID_TAGS: ['style', 'script', 'form'],
    })
}
