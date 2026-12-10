/**
 * Hands the bridge to the page. Sandboxed preloads must be a single CommonJS file, so this can only
 * import types from the rest of the app.
 */
import type { DesktopBridge, DesktopGlobal } from './bridge.js' with { 'resolution-mode': 'import' }

const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron')

const bridge: DesktopBridge = {
  exportPdf: (request) => ipcRenderer.invoke('exportPdf' satisfies keyof DesktopBridge, request),
  showExported: (path) => ipcRenderer.invoke('showExported' satisfies keyof DesktopBridge, path),
}

contextBridge.exposeInMainWorld('notesDesktop' satisfies keyof DesktopGlobal, bridge)
