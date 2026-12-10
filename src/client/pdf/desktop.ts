import type { DesktopBridge, DesktopGlobal } from '../../../desktop/src/bridge'

/** What the desktop app offers this page; `undefined` in a plain browser. */
export const desktop: DesktopBridge | undefined = (window as DesktopGlobal).notesDesktop
