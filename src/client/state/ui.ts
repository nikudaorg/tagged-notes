import type { ReactNode } from 'react'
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

type UiState = {
  readonly menu: { readonly x: number; readonly y: number; readonly items: ReadonlyArray<MenuItem> } | undefined
  readonly toasts: ReadonlyArray<Toast>
  readonly modal: Modal | undefined
  readonly counts: { readonly words: number; readonly chars: number; readonly selection: boolean } | undefined
  readonly theme: Theme
  readonly readableWidth: boolean
}

const storedTheme = localStorage.getItem('theme')
export const useUi = create<UiState>(() => ({
  menu: undefined,
  toasts: [],
  modal: undefined,
  counts: undefined,
  theme: storedTheme === 'dark' || storedTheme === 'light' ? storedTheme : 'system',
  readableWidth: localStorage.getItem('readableWidth') !== 'false',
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
}
