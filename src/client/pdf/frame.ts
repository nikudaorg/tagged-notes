export type PdfSource = {
  readonly title: string
  /** The note's body as sanitized HTML. */
  readonly bodyHtml: string
  /** CSS custom properties for the document root. */
  readonly textCss: ReadonlyArray<readonly [string, string]>
}

/** How long slow images and fonts can hold up an export. */
const loadTimeoutMs = 10_000

/** Width of the text on an A4 page with the 2cm margins set in `app.css`. */
const textWidth = '17cm'

const fileNameOf = (media: Element) => {
  const src = media.getAttribute('src') ?? media.querySelector('source')?.getAttribute('src')
  return decodeURIComponent(src?.split(/[?#]/)[0]?.split('/').pop() ?? '') || media.tagName.toLowerCase()
}

/** Scales down tables and formulas wider than the text: a page can't scroll sideways, so they would be cut off. */
const shrinkWideContent = (doc: Document) => {
  for (const el of doc.querySelectorAll<HTMLElement>('table, .math-block, .katex-display:not(.math-block *)')) {
    const parent = el.parentElement
    if (parent === null) continue
    const { paddingLeft, paddingRight } = getComputedStyle(parent)
    const available = parent.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)
    if (el.scrollWidth > available) el.style.setProperty('zoom', String(available / el.scrollWidth))
  }
}

/** The note as a page of its own, in the light theme and with the app's styles. */
const documentHtml = ({ title, bodyHtml, textCss }: PdfSource) => {
  const doc = document.implementation.createHTMLDocument(title)
  doc.documentElement.dataset.theme = 'light'
  for (const [name, value] of textCss) doc.documentElement.style.setProperty(name, value)
  const charset = doc.createElement('meta')
  charset.setAttribute('charset', 'utf-8')
  doc.head.prepend(charset)
  for (const style of document.querySelectorAll('style, link[rel="stylesheet"]')) doc.head.append(doc.importNode(style, true))

  const article = doc.createElement('article')
  article.className = 'markdown-rendered print-document'
  article.innerHTML = bodyHtml
  // Other notes and vault files can't be reached from a PDF; as links they would point at the local server.
  for (const link of article.querySelectorAll('a.internal-link, a.attachment-link')) link.removeAttribute('href')
  // A page can't play media or show another PDF, so it names the file instead.
  for (const media of article.querySelectorAll('audio, video, iframe')) {
    const name = doc.createElement('span')
    name.className = 'attachment-link'
    name.textContent = fileNameOf(media)
    media.replaceWith(name)
  }
  const heading = doc.createElement('h1')
  heading.className = 'print-title'
  heading.textContent = title
  article.prepend(heading)
  doc.body.className = 'print-body'
  doc.body.append(article)
  return `<!doctype html>${doc.documentElement.outerHTML}`
}

/**
 * Lays the note out in a hidden frame, hands the frame to `use` once its styles, fonts and images are in,
 * and removes it afterwards.
 */
export const withPdfFrame = async <T>(
  source: PdfSource,
  use: (page: { readonly frame: HTMLIFrameElement; readonly missingImages: number }) => Promise<T>,
): Promise<T> => {
  const frame = document.createElement('iframe')
  frame.name = `pdf-${crypto.randomUUID()}`
  frame.style.cssText = `position:fixed;right:0;bottom:0;width:${textWidth};height:0;border:0;visibility:hidden`
  frame.srcdoc = documentHtml(source)
  const loaded = new Promise<void>((resolve) => frame.addEventListener('load', () => resolve(), { once: true }))
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, loadTimeoutMs))
  document.body.append(frame)
  // A PDF takes its title from the window, not from the frame.
  const windowTitle = document.title
  document.title = source.title
  try {
    await Promise.race([loaded.then(() => frame.contentDocument?.fonts.ready), timeout])
    const doc = frame.contentDocument
    // Better no PDF than an empty one.
    if (doc === null || doc.querySelector('.print-document') === null) throw new Error('The note could not be laid out for the PDF')
    shrinkWideContent(doc)
    const missingImages = [...doc.images].filter((img) => !img.complete || img.naturalWidth === 0).length
    return await use({ frame, missingImages })
  } finally {
    document.title = windowTitle
    frame.remove()
  }
}

/** Opens the browser's print dialog for the frame; resolves once the dialog is closed. */
export const printFrame = (frame: HTMLIFrameElement) =>
  new Promise<void>((resolve) => {
    const win = frame.contentWindow
    if (win === null) throw new Error('The PDF frame has no window')
    win.addEventListener('afterprint', () => resolve(), { once: true })
    win.focus()
    win.print()
  })
