/** PDF export: Chromium writes the PDF itself, so text stays text instead of going through the print system. */
import fs from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent, type SaveDialogOptions, type WebFrameMain } from 'electron'
import { z } from 'zod'
import type { DesktopBridge, PdfExport } from './bridge.js'

const requestSchema = z.object({ frameName: z.string().min(1), title: z.string().min(1) })

const handle = <K extends keyof DesktopBridge>(
  channel: K,
  listener: (event: IpcMainInvokeEvent, arg: unknown) => ReturnType<DesktopBridge[K]>,
) => ipcMain.handle(channel, listener)

const writePdf = async (frame: WebFrameMain, filePath: string): Promise<PdfExport> => {
  try {
    const pdf = await frame.printToPDF({
      // Margins come from the page's own `@page` rule.
      pageSize: 'A4',
      preferCSSPageSize: true,
      printBackground: true,
      generateTaggedPDF: true,
      generateDocumentOutline: true,
    })
    await fs.writeFile(filePath, pdf)
    return { kind: 'saved', path: filePath }
  } catch (e) {
    return { kind: 'failed', message: e instanceof Error ? e.message : String(e) }
  }
}

/** Answers the page's export requests. `isAppUrl` decides which pages may ask. */
export const registerPdfExport = (isAppUrl: (url: string) => boolean) => {
  const exported = new Set<string>()

  const senderFrame = (event: IpcMainInvokeEvent) => {
    const frame = event.senderFrame
    if (frame === null || !isAppUrl(frame.url)) throw new Error('Only the notes app can export')
    return frame
  }

  handle('exportPdf', async (event, arg): Promise<PdfExport> => {
    const { frameName, title } = requestSchema.parse(arg)
    const frame = senderFrame(event).framesInSubtree.find((f) => f.name === frameName)
    if (frame === undefined) throw new Error(`The page has no frame called ${frameName}`)
    const options: SaveDialogOptions = { defaultPath: `${title}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] }
    const win = BrowserWindow.fromWebContents(event.sender)
    const { canceled, filePath } = await (win === null ? dialog.showSaveDialog(options) : dialog.showSaveDialog(win, options))
    if (canceled) return { kind: 'cancelled' }
    const result = await writePdf(frame, filePath)
    if (result.kind === 'saved') exported.add(path.resolve(result.path))
    return result
  })

  handle('showExported', async (event, arg) => {
    senderFrame(event)
    const filePath = path.resolve(z.string().parse(arg))
    if (exported.has(filePath)) shell.showItemInFolder(filePath)
  })
}
