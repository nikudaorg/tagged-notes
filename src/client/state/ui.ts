import type { ReactNode } from 'react'
import { z } from 'zod'
import { create } from 'zustand'

export type MenuItem =
  | { readonly kind: 'item'; readonly label: string; readonly icon?: ReactNode; readonly hint?: string; readonly danger?: boolean; readonly disabled?: boolean; readonly run: () => void }
  | { readonly kind: 'separator' }

export type Toast = { readonly id: number; readonly message: string; readonly action?: { label: string; run: () => void }; readonly tone: 'info' | 'error' }

export type Modal =
  | { readonly kind: 'switcher'; readonly purpose: 'open' | 'link' }
  | { readonly kind: 'palette' }
  | { readonly kind: 'tagPicker'; readonly title: string; readonly onPick: (tag: string) => void }
  | { readonly kind: 'confirm'; readonly title: string; readonly message: string; readonly confirmLabel: string; readonly danger: boolean; readonly onConfirm: () => void }
  | { readonly kind: 'settings' }

export type Theme = 'system' | 'dark' | 'light'

/**
 * App-wide text layout settings: each one's range, default and the CSS variable it drives.
 * They apply to every note, in the editor, the reading view and PDF export.
 */
export const textSettings = {
  lineHeight: { name: 'Line height', min: 1.2, max: 2.4, step: 0.05, initial: 1.5, cssVar: '--line-height', unit: '' },
  paragraphSpacing: { name: 'Paragraph spacing', min: 0, max: 2, step: 0.05, initial: 0, cssVar: '--paragraph-spacing', unit: 'em' },
} as const
export type TextSetting = keyof typeof textSettings
export type TextSettings = { readonly [K in TextSetting]: number }

const textSettingKeys = Object.keys(textSettings) as ReadonlyArray<TextSetting>

/** A stored value outside the setting's range (or not a number) is ignored; no stored value means the default. */
const storedTextSetting = (key: TextSetting) => {
  const { min, max, initial } = textSettings[key]
  const raw = localStorage.getItem(key)
  if (raw === null) return initial
  const parsed = z.coerce.number().min(min).max(max).safeParse(raw)
  return parsed.success ? parsed.data : initial
}

/** CSS custom properties that apply the text settings, e.g. to set on the document root. */
export const textSettingsCss = (values: TextSettings): ReadonlyArray<readonly [string, string]> =>
  textSettingKeys.map((key) => [textSettings[key].cssVar, `${values[key]}${textSettings[key].unit}`])

type UiState = {
  readonly menu: { readonly x: number; readonly y: number; readonly items: ReadonlyArray<MenuItem> } | undefined
  readonly toasts: ReadonlyArray<Toast>
  readonly modal: Modal | undefined
  readonly counts: { readonly words: number; readonly chars: number; readonly selection: boolean } | undefined
  readonly theme: Theme
  readonly readableWidth: boolean
  readonly text: TextSettings
}

const storedTheme = localStorage.getItem('theme')
export const useUi = create<UiState>(() => ({
  menu: undefined,
  toasts: [],
  modal: undefined,
  counts: undefined,
  theme: storedTheme === 'dark' || storedTheme === 'light' ? storedTheme : 'system',
  readableWidth: localStorage.getItem('readableWidth') !== 'false',
  text: { lineHeight: storedTextSetting('lineHeight'), paragraphSpacing: storedTextSetting('paragraphSpacing') },
}))

let toastSeq = 0

export const ui = {
  openMenu: (e: { clientX: number; clientY: number }, items: ReadonlyArray<MenuItem>) =>
    useUi.setState({ menu: { x: e.clientX, y: e.clientY, items } }),
  closeMenu: () => useUi.setState({ menu: undefined }),

  toast: (message: string, options: { action?: Toast['action']; tone?: Toast['tone'] } = {}) => {
    const id = ++toastSeq
    const toast: Toast = { id, message, tone: options.tone ?? 'info', ...(options.action ? { action: options.action } : {}) }
    useUi.setState((s) => ({ toasts: [...s.toasts, toast].slice(-4) }))
    setTimeout(() => ui.dismiss(id), options.action ? 7000 : 3500)
  },
  error: (e: unknown) => ui.toast(e instanceof Error ? e.message : String(e), { tone: 'error' }),
  dismiss: (id: number) => useUi.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  openModal: (modal: Modal) => useUi.setState({ modal, menu: undefined }),
  closeModal: () => useUi.setState({ modal: undefined }),

  setCounts: (counts: UiState['counts']) => useUi.setState({ counts }),

  setTheme: (theme: Theme) => {
    localStorage.setItem('theme', theme)
    useUi.setState({ theme })
  },
  setReadableWidth: (readableWidth: boolean) => {
    localStorage.setItem('readableWidth', String(readableWidth))
    useUi.setState({ readableWidth })
  },
  setTextSetting: (key: TextSetting, value: number) => {
    localStorage.setItem(key, String(value))
    useUi.setState((s) => ({ text: { ...s.text, [key]: value } }))
  },
}
