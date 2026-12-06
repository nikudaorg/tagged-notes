import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { Facet, StateEffect, StateField, type EditorState, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { pageBreakPattern } from '../../shared'
import { audioExtensions, imageExtensions, pdfExtension, renderMath, toggleMarkerLength, videoExtensions, type ToggleState } from '../markdown'
import { flipToggle, keepCursorOutOfHiddenToggles, toggleContentHidden, toggleItemOf, type ToggleItem } from './toggle'

/** What the editor needs from the app around it. */
export type EditorHost = {
  readonly fileUrl: (relPath: string) => string
  readonly linkExists: (target: string) => boolean
  readonly openLink: (target: string, where: 'current' | 'newTab') => void
  readonly noteTitles: () => ReadonlyArray<string>
  readonly createLinkedNote: (title: string) => Promise<void>
  readonly upload: (files: ReadonlyArray<File>) => Promise<ReadonlyArray<{ name: string; relPath: string; mime: string }>>
  readonly renderMarkdown: (source: string) => string
}

export const editorHost = Facet.define<EditorHost, EditorHost | undefined>({ combine: (values) => values[0] })

/** The host of an editor. Every editor is created with one, so a missing host is a bug. */
export const hostOf = (state: EditorState): EditorHost => {
  const host = state.facet(editorHost)
  if (host === undefined) throw new Error('editor created without editorHost')
  return host
}

const isExternal = (url: string) => /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')
export const resolveUrl = (state: EditorState, url: string) =>
  isExternal(url) ? url : hostOf(state).fileUrl(decodeURI(url.replace(/^<|>$/g, '')))

// ------------------------------------------------------------------ widgets

class MathWidget extends WidgetType {
  constructor(readonly tex: string, readonly display: boolean) {
    super()
  }
  eq(other: MathWidget) {
    return other.tex === this.tex && other.display === this.display
  }
  toDOM() {
    const el = document.createElement(this.display ? 'div' : 'span')
    el.className = this.display ? 'cm-math cm-math-block' : 'cm-math'
    el.innerHTML = renderMath(this.tex, this.display)
    return el
  }
  ignoreEvent() {
    return false
  }
}

class MediaWidget extends WidgetType {
  constructor(readonly url: string, readonly name: string) {
    super()
  }
  eq(other: MediaWidget) {
    return other.url === this.url && other.name === this.name
  }
  toDOM() {
    const wrap = document.createElement('span')
    wrap.className = 'cm-media'
    const path = this.name.split(/[?#]/)[0] ?? ''
    if (imageExtensions.test(path) || isExternal(this.url) && !/\.\w+$/.test(path)) {
      const img = document.createElement('img')
      img.src = this.url
      img.alt = this.name
      img.loading = 'lazy'
      wrap.append(img)
    } else if (videoExtensions.test(path)) {
      const v = document.createElement('video')
      v.src = this.url
      v.controls = true
      wrap.append(v)
    } else if (audioExtensions.test(path)) {
      const a = document.createElement('audio')
      a.src = this.url
      a.controls = true
      wrap.append(a)
    } else if (pdfExtension.test(path)) {
      const f = document.createElement('iframe')
      f.src = this.url
      f.className = 'pdf-embed'
      wrap.append(f)
    } else {
      const a = document.createElement('a')
      a.href = this.url
      a.target = '_blank'
      a.className = 'attachment-link'
      a.textContent = this.name.split('/').pop() ?? this.name
      wrap.append(a)
    }
    return wrap
  }
  ignoreEvent(e: Event) {
    // Let media controls work; a plain click on an image moves the cursor there to edit it.
    return !(e.target instanceof HTMLImageElement)
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly markerFrom: number) {
    super()
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.markerFrom === this.markerFrom
  }
  toDOM(view: EditorView) {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'task-checkbox'
    box.checked = this.checked
    box.addEventListener('mousedown', (e) => {
      e.preventDefault()
      view.dispatch({ changes: { from: this.markerFrom + 1, to: this.markerFrom + 2, insert: this.checked ? ' ' : 'x' } })
    })
    return box
  }
  ignoreEvent() {
    return true
  }
}

class ToggleWidget extends WidgetType {
  constructor(readonly state: ToggleState, readonly markerFrom: number, readonly empty: boolean) {
    super()
  }
  eq(other: ToggleWidget) {
    return other.state === this.state && other.markerFrom === this.markerFrom && other.empty === this.empty
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span')
    el.className = `cm-toggle is-${this.state}${this.empty ? ' is-empty' : ''}`
    el.setAttribute('role', 'button')
    el.setAttribute('aria-expanded', String(this.state === 'open'))
    el.setAttribute('aria-label', this.state === 'open' ? 'Close' : 'Open')
    el.addEventListener('mousedown', (e) => {
      e.preventDefault()
      view.dispatch({ changes: flipToggle(this) })
    })
    return el
  }
  ignoreEvent() {
    return true
  }
}

class TextWidget extends WidgetType {
  constructor(readonly text: string, readonly className: string) {
    super()
  }
  eq(other: TextWidget) {
    return other.text === this.text && other.className === this.className
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = this.className
    el.textContent = this.text
    return el
  }
}

class HtmlBlockWidget extends WidgetType {
  constructor(readonly html: string, readonly className: string) {
    super()
  }
  eq(other: HtmlBlockWidget) {
    return other.html === this.html
  }
  toDOM() {
    const el = document.createElement('div')
    el.className = this.className
    el.innerHTML = this.html
    return el
  }
  ignoreEvent() {
    return false
  }
}

// ------------------------------------------------------------------ decorations

const hidden = Decoration.replace({})
const mark = (cls: string, attributes?: Record<string, string>) => Decoration.mark({ class: cls, ...(attributes ? { attributes } : {}) })
const line = (cls: string) => Decoration.line({ class: cls })

const setFocus = StateEffect.define<boolean>()
/** Re-renders decorations when something outside the document changed, such as which notes exist. */
export const refreshLivePreview = StateEffect.define<null>()
const focusField = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setFocus) ? e.value : v), value),
})

const children = (node: SyntaxNode, name: string) => {
  const result: SyntaxNode[] = []
  for (let c = node.firstChild; c !== null; c = c.nextSibling) if (c.name === name) result.push(c)
  return result
}

const calloutPattern = /^\s*>\s*\[!([\w-]+)\][+-]?\s?/

const buildDecorations = (state: EditorState): DecorationSet => {
  const doc = state.doc
  const tree = ensureSyntaxTree(state, doc.length, 200) ?? syntaxTree(state)
  const focused = state.field(focusField)
  const ranges = state.selection.ranges
  /** Raw markup shows wherever the cursor or selection touches; elsewhere it renders. */
  const touched = (from: number, to: number) => focused && ranges.some((r) => r.from <= to && r.to >= from)
  const lineSpan = (from: number, to: number) => ({ from: doc.lineAt(from).from, to: doc.lineAt(to).to })
  const decos: Range<Decoration>[] = []
  const hide = (from: number, to: number) => {
    if (from < to) decos.push(hidden.range(from, to))
  }
  /** End of a list or task marker together with the one space or tab that separates it from the item's text. */
  const markerSlotEnd = (markerEnd: number) =>
    Math.min(doc.lineAt(markerEnd).to, markerEnd + (/[ \t]/.test(doc.sliceString(markerEnd, markerEnd + 1)) ? 1 : 0))
  /** The toggle widget in place of the list and toggle markers, and a closed toggle's nested content hidden. */
  const decorateToggle = (toggle: ToggleItem) => {
    const markerTo = toggle.markerFrom + toggleMarkerLength
    const empty = toggle.titleTo >= toggle.to
    if (!touched(toggle.listMark.from, markerTo)) {
      decos.push(Decoration.replace({ widget: new ToggleWidget(toggle.state, toggle.markerFrom, empty) }).range(toggle.listMark.from, markerTo))
    }
    if (toggleContentHidden(toggle, ranges)) hide(toggle.titleTo, toggle.to)
  }
  const lineClass = (from: number, to: number, cls: string) => {
    for (let pos = doc.lineAt(from).from; pos <= to; ) {
      const l = doc.lineAt(pos)
      decos.push(line(cls).range(l.from))
      pos = l.to + 1
    }
  }

  tree.iterate({
    enter: (ref) => {
      const node = ref.node
      const { from, to, name } = ref
      const heading = /^ATXHeading(\d)$/.exec(name)
      if (heading !== null) {
        decos.push(line(`cm-h cm-h${heading[1]}`).range(doc.lineAt(from).from))
        const markNode = children(node, 'HeaderMark')[0]
        if (markNode !== undefined && !touched(from, to)) {
          hide(markNode.from, Math.min(to, markNode.to + (doc.sliceString(markNode.to, markNode.to + 1) === ' ' ? 1 : 0)))
        }
        return
      }
      const setext = /^SetextHeading(\d)$/.exec(name)
      if (setext !== null) {
        decos.push(line(`cm-h cm-h${setext[1]}`).range(doc.lineAt(from).from))
        return
      }

      switch (name) {
        case 'Emphasis':
        case 'StrongEmphasis':
        case 'Strikethrough':
        case 'Highlight':
        case 'InlineCode': {
          if (name === 'Highlight') decos.push(mark('cm-highlight').range(from, to))
          if (name === 'InlineCode') decos.push(mark('cm-inline-code').range(from, to))
          if (!touched(from, to)) {
            const markName = { Emphasis: 'EmphasisMark', StrongEmphasis: 'EmphasisMark', Strikethrough: 'StrikethroughMark', Highlight: 'HighlightMark', InlineCode: 'CodeMark' }[name]
            for (const m of children(node, markName)) hide(m.from, m.to)
          }
          return
        }

        case 'Link': {
          const marks = children(node, 'LinkMark')
          const url = children(node, 'URL')[0]
          const open = marks[0]
          const close = marks[1]
          if (open === undefined || close === undefined || url === undefined) return
          const href = doc.sliceString(url.from, url.to)
          if (touched(from, to)) {
            decos.push(mark('cm-link').range(open.to, close.from))
            return
          }
          hide(from, open.to)
          hide(close.from, to)
          if (open.to < close.from) decos.push(mark('cm-link cm-rendered', { 'data-href': resolveUrl(state, href) }).range(open.to, close.from))
          return false
        }

        case 'Image': {
          if (touched(from, to)) return
          const url = children(node, 'URL')[0]
          if (url === undefined) return
          const href = doc.sliceString(url.from, url.to)
          decos.push(Decoration.replace({ widget: new MediaWidget(resolveUrl(state, href), href.replace(/^<|>$/g, '')) }).range(from, to))
          return false
        }

        case 'URL':
        case 'Autolink': {
          if (node.parent?.name === 'Link' || node.parent?.name === 'Image' || node.parent?.name === 'LinkReference') return
          const text = doc.sliceString(from, to).replace(/^<|>$/g, '')
          const href = /^www\./.test(text) ? `https://${text}` : text
          decos.push(mark('cm-url cm-rendered', { 'data-href': href }).range(from, to))
          return false
        }

        case 'Wikilink': {
          const inner = doc.sliceString(from + 2, to - 2)
          const [targetPart = '', alias] = inner.split('|')
          const target = targetPart.split('#')[0]?.trim() ?? ''
          const embed = from > 0 && doc.sliceString(from - 1, from) === '!'
          const start = embed ? from - 1 : from
          if (touched(start, to)) {
            decos.push(mark('cm-wikilink-raw').range(start, to))
            return false
          }
          if (embed && /\.\w+$/.test(target) && !/\.md$/i.test(target)) {
            decos.push(Decoration.replace({ widget: new MediaWidget(hostOf(state).fileUrl(target), target) }).range(start, to))
            return false
          }
          const exists = hostOf(state).linkExists(target)
          const textFrom = alias !== undefined ? from + 2 + targetPart.length + 1 : from + 2
          hide(start, textFrom)
          hide(to - 2, to)
          if (textFrom < to - 2) {
            decos.push(mark(`cm-wikilink cm-rendered${exists ? '' : ' is-unresolved'}`, { 'data-target': target }).range(textFrom, to - 2))
          }
          return false
        }

        case 'InlineMath': {
          const m = children(node, 'InlineMathMark')
          const open = m[0]
          const close = m[1]
          if (open === undefined || close === undefined) return
          if (touched(from, to)) {
            decos.push(mark('cm-math-src').range(from, to))
            return false
          }
          const display = open.to - open.from === 2
          decos.push(Decoration.replace({ widget: new MathWidget(doc.sliceString(open.to, close.from), display) }).range(from, to))
          return false
        }

        case 'BlockMath': {
          const span = lineSpan(from, to)
          if (touched(span.from, span.to)) {
            lineClass(from, to, 'cm-math-src-line')
            return false
          }
          const m = children(node, 'BlockMathMark')
          const texFrom = m[0]?.to ?? from
          const texTo = m.length > 1 ? (m[m.length - 1]?.from ?? to) : to
          decos.push(Decoration.replace({ widget: new MathWidget(doc.sliceString(texFrom, texTo).trim(), true), block: true }).range(span.from, span.to))
          return false
        }

        case 'Table': {
          const span = lineSpan(from, to)
          if (touched(span.from, span.to)) return
          const html = hostOf(state).renderMarkdown(doc.sliceString(span.from, span.to))
          decos.push(Decoration.replace({ widget: new HtmlBlockWidget(html, 'cm-table-widget markdown-rendered'), block: true }).range(span.from, span.to))
          return false
        }

        case 'Task': {
          const marker = children(node, 'TaskMarker')[0]
          const listMark = node.parent !== null ? children(node.parent, 'ListMark')[0] : undefined
          if (marker === undefined) return
          const checked = /x/i.test(doc.sliceString(marker.from, marker.to))
          const start = listMark?.from ?? marker.from
          // Starts after the marker slot (see ListItem) so it doesn't split the slot in two.
          if (checked && markerSlotEnd(marker.to) < to) decos.push(mark('cm-task-done').range(markerSlotEnd(marker.to), to))
          if (!touched(start, marker.to)) {
            decos.push(Decoration.replace({ widget: new CheckboxWidget(checked, marker.from) }).range(start, marker.to))
          }
          return
        }

        case 'ListItem': {
          const listMark = children(node, 'ListMark')[0]
          if (listMark === undefined) return
          const toggle = toggleItemOf(doc, node)
          if (toggle !== undefined) decorateToggle(toggle)
          const first = doc.lineAt(listMark.from)
          // Only indentation may precede the marker; a list inside a blockquote keeps its plain layout.
          // (A nested item's node starts at its parent's content column, which can be before its own marker.)
          if (!/^[ \t]*$/.test(doc.sliceString(first.from, listMark.from))) return
          const taskMarker = children(node, 'Task').flatMap((task) => children(task, 'TaskMarker'))[0]
          const kind = toggle !== undefined ? 'toggle' : taskMarker !== undefined ? 'task' : node.parent?.name === 'OrderedList' ? 'ordered' : 'bullet'
          let depth = -1
          for (let p = node.parent; p !== null; p = p.parent) if (p.name === 'BulletList' || p.name === 'OrderedList') depth++
          const slotEnd = markerSlotEnd(toggle !== undefined ? toggle.markerFrom + toggleMarkerLength : (taskMarker?.to ?? listMark.to))
          decos.push(Decoration.line({ class: `cm-list-line cm-list-${kind}`, attributes: { style: `--list-depth: ${depth}` } }).range(first.from))
          hide(first.from, listMark.from)
          // Start-inclusive so it sorts before, and wraps, the bullet, checkbox or toggle widget that replaces the marker.
          decos.push(Decoration.mark({ class: 'cm-list-marker', inclusiveStart: true }).range(listMark.from, slotEnd))
          return
        }

        case 'ListMark': {
          const item = node.parent
          if (item?.parent?.name !== 'BulletList') return
          if (node.nextSibling?.name === 'Task' || children(item, 'Task').length > 0 || toggleItemOf(doc, item) !== undefined) return
          if (!touched(from, to + 1)) decos.push(Decoration.replace({ widget: new TextWidget('•', 'cm-bullet') }).range(from, to))
          return
        }

        case 'Blockquote': {
          const firstLine = doc.lineAt(from)
          const callout = calloutPattern.exec(firstLine.text)
          lineClass(from, to, callout !== null ? `cm-quote cm-callout cm-callout-${(callout[1] ?? 'note').toLowerCase()}` : 'cm-quote')
          if (callout !== null) {
            decos.push(line('cm-callout-title').range(firstLine.from))
            if (!touched(firstLine.from, firstLine.to)) {
              const markerEnd = firstLine.from + callout[0].length
              const hasTitle = firstLine.to > markerEnd
              const type = callout[1] ?? 'note'
              hide(firstLine.from, markerEnd)
              if (!hasTitle) decos.push(Decoration.widget({ widget: new TextWidget(type.charAt(0).toUpperCase() + type.slice(1), 'cm-callout-label'), side: 1 }).range(markerEnd))
            }
          }
          return
        }

        case 'QuoteMark': {
          const l = doc.lineAt(from)
          if (touched(l.from, l.to)) return
          if (calloutPattern.test(l.text) && l.from === doc.lineAt(node.parent?.from ?? from).from) return
          hide(from, Math.min(l.to, to + (doc.sliceString(to, to + 1) === ' ' ? 1 : 0)))
          return
        }

        case 'HorizontalRule': {
          if (!touched(from, to)) decos.push(Decoration.replace({ widget: new TextWidget('', 'cm-hr') }).range(from, to))
          return
        }

        case 'FencedCode': {
          lineClass(from, to, 'cm-codeblock')
          decos.push(line('cm-codeblock-begin').range(doc.lineAt(from).from))
          decos.push(line('cm-codeblock-end').range(doc.lineAt(to).from))
          return
        }

        case 'FootnoteRef': {
          decos.push(mark('cm-footnote-ref').range(from, to))
          return
        }
      }
      return
    },
  })

  for (let i = 1; i <= doc.lines; i++) {
    const l = doc.line(i)
    // Paragraph spacing goes after lines with text only, so blank separator lines don't add to it.
    if (l.length === 0) decos.push(line('cm-blank-line').range(l.from))
    if (!pageBreakPattern.test(l.text)) continue
    if (touched(l.from, l.to)) decos.push(line('cm-pagebreak-src').range(l.from))
    else decos.push(Decoration.replace({ widget: new TextWidget('Page break', 'cm-pagebreak') }).range(l.from, l.to))
  }

  return Decoration.set(decos, true)
}

const decorationsField = StateField.define<DecorationSet>({
  create: buildDecorations,
  update: (value, tr) =>
    tr.docChanged || tr.selection !== undefined || tr.effects.some((e) => e.is(setFocus) || e.is(refreshLivePreview)) ? buildDecorations(tr.state) : value,
  provide: (f) => EditorView.decorations.from(f),
})

/** Obsidian-style live preview: markup renders everywhere except where you are editing. */
export const livePreview = [
  focusField,
  keepCursorOutOfHiddenToggles,
  decorationsField,
  EditorView.focusChangeEffect.of((_state, focusing) => setFocus.of(focusing)),
]
