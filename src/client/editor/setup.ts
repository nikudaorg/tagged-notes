import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { EditorState, type Extension } from '@codemirror/state'
import { drawSelection, dropCursor, EditorView, keymap } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { continueToggle, flipToggleAtCursor, followLinkAtCursor, insertAttachments, insertMarkdownLink, toggleChecklist, toggleWrap } from './commands'
import { wikilinkCompletion } from './completion'
import { editorHost, hostOf, livePreview, type EditorHost } from './livePreview'
import { obsidianMarkdown } from './syntax'

const highlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: '700', color: 'var(--text-heading)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: '700', color: 'var(--text-bold)' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--text-muted)' },
  { tag: t.link, color: 'var(--text-accent)' },
  { tag: t.url, color: 'var(--text-faint)' },
  { tag: t.processingInstruction, color: 'var(--text-faint)' },
  { tag: t.quote, color: 'var(--text-muted)' },
  { tag: t.monospace, fontFamily: 'var(--font-mono)' },
  { tag: t.labelName, color: 'var(--text-accent)' },
  { tag: t.contentSeparator, color: 'var(--text-faint)' },
  { tag: t.meta, color: 'var(--text-faint)' },
  // Code inside fenced blocks.
  { tag: t.keyword, color: 'var(--code-keyword)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--code-string)' },
  { tag: t.comment, color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [t.number, t.bool, t.null], color: 'var(--code-number)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--code-function)' },
  { tag: [t.typeName, t.className], color: 'var(--code-type)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--code-property)' },
  { tag: [t.operator, t.punctuation], color: 'var(--code-punctuation)' },
  { tag: t.tagName, color: 'var(--code-tag)' },
])

const formatKeymap = keymap.of([
  { key: 'Mod-b', run: toggleWrap('**') },
  { key: 'Mod-i', run: toggleWrap('*') },
  { key: 'Mod-Shift-x', run: toggleWrap('~~') },
  { key: 'Mod-Shift-h', run: toggleWrap('==') },
  { key: 'Mod-e', run: () => false },
  { key: 'Mod-`', run: toggleWrap('`') },
  { key: 'Mod-l', run: toggleChecklist },
  { key: 'Mod-k', run: insertMarkdownLink },
  { key: 'Alt-Enter', run: followLinkAtCursor },
  { key: 'Mod-Enter', run: flipToggleAtCursor },
  { key: 'Enter', run: continueToggle },
])

const filesOf = (data: DataTransfer | null) => [...(data?.files ?? [])]

const mouseAndFiles = EditorView.domEventHandlers({
  mousedown: (e, view) => {
    const el = e.target instanceof Element ? e.target.closest('[data-target], [data-href]') : null
    if (el === null || e.button > 1) return false
    const rendered = el.classList.contains('cm-rendered')
    const newTab = e.button === 1 || e.metaKey || e.ctrlKey
    if (!rendered && !newTab) return false
    e.preventDefault()
    const target = el.getAttribute('data-target')
    const href = el.getAttribute('data-href')
    if (target !== null) hostOf(view.state).openLink(target, newTab ? 'newTab' : 'current')
    else if (href !== null) window.open(href, '_blank', 'noopener')
    return true
  },
  paste: (e, view) => {
    const files = filesOf(e.clipboardData)
    if (files.length === 0) return false
    e.preventDefault()
    void insertAttachments(view, files, view.state.selection.main.from)
    return true
  },
  drop: (e, view) => {
    const files = filesOf(e.dataTransfer)
    if (files.length === 0) return false
    e.preventDefault()
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head
    void insertAttachments(view, files, pos)
    return true
  },
})

export const editorExtensions = (host: EditorHost, onUpdate: Extension): Extension[] => [
  editorHost.of(host),
  history(),
  drawSelection(),
  dropCursor(),
  indentOnInput(),
  closeBrackets(),
  highlightSelectionMatches(),
  autocompletion({ override: [wikilinkCompletion], icons: false, activateOnTyping: true }),
  markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [obsidianMarkdown], addKeymap: false }),
  syntaxHighlighting(highlight),
  livePreview,
  search({ top: true }),
  EditorView.lineWrapping,
  EditorState.allowMultipleSelections.of(true),
  EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences' }),
  formatKeymap,
  keymap.of([...closeBracketsKeymap, ...completionKeymap, ...markdownKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
  mouseAndFiles,
  onUpdate,
]
