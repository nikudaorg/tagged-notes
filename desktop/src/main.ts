/**
 * The desktop app: a window onto the local notes server that the OS treats as an app of its own
 * (own name, icon, Dock entry and app-switcher entry), with every shortcut going to the page.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  nativeTheme,
  screen,
  shell,
  type BrowserWindowConstructorOptions,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
  type Rectangle,
  type WebContents,
} from 'electron'
import { z } from 'zod'
import { appConfigFileName, appConfigSchema } from './config.js'
import { registerPdfExport } from './pdfExport.js'

const config = appConfigSchema.parse(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, appConfigFileName), 'utf8')))
const appOrigin = new URL(config.serverUrl).origin
const isAppUrl = (url: string) => URL.canParse(url) && new URL(url).origin === appOrigin

app.setName(config.name)
app.setPath('userData', path.join(app.getPath('appData'), config.name))

// ------------------------------------------------------------------ server

/** The launchd service the README sets up to run the server in the background. */
const serverService = 'local.notes-app'

const serverResponds = async () => {
  try {
    return (await fetch(config.serverUrl, { signal: AbortSignal.timeout(1000) })).ok
  } catch {
    return false
  }
}

const startServerService = () =>
  new Promise<void>((resolve) => {
    if (process.platform !== 'darwin' || process.getuid === undefined) return resolve()
    // Fails harmlessly when the service isn't installed; the caller then reports the server as unreachable.
    execFile('/bin/launchctl', ['kickstart', `gui/${process.getuid()}/${serverService}`], () => resolve())
  })

const waitForServer = async (attempts: number): Promise<boolean> => {
  for (let i = 0; i < attempts; i++) {
    if (await serverResponds()) return true
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return false
}

/** Resolves once the server answers, starting its background service if needed; `false` if the user gives up. */
const ensureServer = async (): Promise<boolean> => {
  if (await serverResponds()) return true
  await startServerService()
  if (await waitForServer(40)) return true
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: `${config.name} can't reach the notes server`,
    detail: `Nothing answers at ${config.serverUrl}. Start it with "pnpm start" in the notes-app-web folder, or set up the background service described in its README.`,
    buttons: ['Try Again', 'Quit'],
    defaultId: 0,
    cancelId: 1,
  })
  return response === 0 ? ensureServer() : false
}

// ------------------------------------------------------------------ windows

const boundsSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().min(400),
  height: z.number().int().min(300),
})
const boundsFile = () => path.join(app.getPath('userData'), 'window-bounds.json')

/** Where the main window was last time, if that spot is still on a connected display. */
const savedBounds = (): Rectangle | undefined => {
  if (!fs.existsSync(boundsFile())) return undefined
  const parsed = z
    .string()
    .transform((text, ctx) => {
      try {
        return JSON.parse(text) as unknown
      } catch {
        ctx.addIssue({ code: 'custom', message: 'not JSON' })
        return z.NEVER
      }
    })
    .pipe(boundsSchema)
    .safeParse(fs.readFileSync(boundsFile(), 'utf8'))
  // A damaged file only costs the window its last position.
  if (!parsed.success) return undefined
  const b = parsed.data
  const visible = screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y)
  return visible ? b : undefined
}

const windowOptions = (): BrowserWindowConstructorOptions => ({
  minWidth: 480,
  minHeight: 320,
  // Matches the app's background so a new window doesn't flash white in dark mode.
  backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff',
  webPreferences: {
    contextIsolation: true,
    sandbox: true,
    spellcheck: true,
    plugins: true,
    preload: path.join(import.meta.dirname, 'preload.cjs'),
  },
})

let mainWindow: BrowserWindow | undefined
/** Set while the main window is being opened, so launch and Dock activation don't open two. */
let opening: Promise<void> | undefined

const createMainWindow = async () => {
  if (!(await ensureServer())) return app.quit()
  const win = new BrowserWindow({ width: 1200, height: 800, ...savedBounds(), ...windowOptions(), show: false })
  mainWindow = win
  win.once('ready-to-show', () => win.show())
  win.on('close', () => fs.writeFileSync(boundsFile(), JSON.stringify(win.getNormalBounds())))
  win.on('closed', () => (mainWindow = undefined))
  await win.loadURL(config.serverUrl)
}

const openMainWindow = (): Promise<void> => {
  if (mainWindow !== undefined) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    return Promise.resolve()
  }
  opening ??= createMainWindow().finally(() => (opening = undefined))
  return opening
}

// ------------------------------------------------------------------ page behaviour

const contextMenu = (contents: WebContents, p: ContextMenuParams): MenuItemConstructorOptions[] => {
  const spelling: MenuItemConstructorOptions[] =
    p.misspelledWord === ''
      ? []
      : [
          ...p.dictionarySuggestions.map((word): MenuItemConstructorOptions => ({ label: word, click: () => contents.replaceMisspelling(word) })),
          { label: 'Learn Spelling', click: () => contents.session.addWordToSpellCheckerDictionary(p.misspelledWord) },
          { type: 'separator' },
        ]
  const link: MenuItemConstructorOptions[] =
    p.linkURL === '' || isAppUrl(p.linkURL)
      ? []
      : [
          { label: 'Open Link in Browser', click: () => void shell.openExternal(p.linkURL) },
          { label: 'Copy Link', click: () => clipboard.writeText(p.linkURL) },
          { type: 'separator' },
        ]
  const editing: MenuItemConstructorOptions[] = p.isEditable
    ? [
        { role: 'cut', enabled: p.editFlags.canCut },
        { role: 'copy', enabled: p.editFlags.canCopy },
        { role: 'paste', enabled: p.editFlags.canPaste },
        { role: 'selectAll' },
      ]
    : [{ role: 'copy', enabled: p.editFlags.canCopy }, { role: 'selectAll' }]
  return [...spelling, ...link, ...editing]
}

registerPdfExport(isAppUrl)

app.on('web-contents-created', (_e, contents) => {
  // The app opens notes in new windows itself; anything outside it belongs in the browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) return { action: 'allow', overrideBrowserWindowOptions: windowOptions() }
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (e, url) => {
    if (isAppUrl(url)) return
    e.preventDefault()
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
  })
  // Fires only where the page doesn't show its own menu.
  contents.on('context-menu', (_e, params) => Menu.buildFromTemplate(contextMenu(contents, params)).popup())
})

/**
 * No menu item claims ⌘W, ⌘T, ⌘N or Ctrl+Tab: the app uses them for its tabs and notes.
 * The window closes with ⇧⌘W instead.
 */
const menu: MenuItemConstructorOptions[] = [
  ...(process.platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
  { role: 'editMenu' },
  {
    label: 'View',
    submenu: [
      { role: 'reload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  },
  {
    role: 'windowMenu',
    submenu: [
      { role: 'minimize' },
      { role: 'zoom' },
      { label: 'Close Window', accelerator: 'CommandOrControl+Shift+W', click: (_item, win) => win?.close() },
      { type: 'separator' },
      { role: 'front' },
    ],
  },
]

// ------------------------------------------------------------------ lifecycle

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => void openMainWindow())
  // Clicking the Dock icon with no window open brings the main window back.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void openMainWindow()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(Menu.buildFromTemplate(menu))
    return openMainWindow()
  })
}
