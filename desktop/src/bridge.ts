/**
 * What the desktop app offers the page it shows. The page imports these types too, so this file must not
 * import anything: the web project is checked without the desktop project's dependencies.
 */
export type PdfExport =
  | { readonly kind: 'saved'; readonly path: string }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly message: string }

export type DesktopBridge = {
  /**
   * Asks where to save, then writes the page's frame called `frameName` there as a PDF with real text.
   * `title` is the suggested file name, without the extension.
   */
  readonly exportPdf: (request: { readonly frameName: string; readonly title: string }) => Promise<PdfExport>
  /** Shows a file this app exported in Finder (or the system's file manager). */
  readonly showExported: (path: string) => Promise<void>
}

/** The page finds the bridge under this global; in a plain browser there is none. */
export type DesktopGlobal = { readonly notesDesktop?: DesktopBridge }
