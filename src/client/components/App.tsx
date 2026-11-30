import { CalendarDays, Command, PanelLeft, Search } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { openDailyNote } from '../actions'
import { trpc } from '../api'
import { formatKeys } from '../platform'
import { sidebar, textSettingsCss, ui, useSidebar, useUi, type Workspace as WorkspaceInfo } from '../state'
import { IconButton } from './IconButton'
import { ContextMenu, Modal, StatusBar, Toasts } from './Overlays'
import { Sidebar } from './Sidebar'
import { Workspace } from './Workspace'

const useTheme = () => {
  const theme = useUi((s) => s.theme)
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

const useTextSettings = () => {
  const text = useUi((s) => s.text)
  // Before paint: the text styles have no fallback values.
  useLayoutEffect(() => {
    for (const [name, value] of textSettingsCss(text)) document.documentElement.style.setProperty(name, value)
  }, [text])
}

export function Themed({ children }: { children: React.ReactNode }) {
  useTheme()
  useTextSettings()
  return (
    <>
      {children}
      <ContextMenu />
      <Modal />
      <Toasts />
    </>
  )
}

export function App({ ws }: { ws: WorkspaceInfo }) {
  const open = useSidebar((s) => s.open)
  const [vaultName, setVaultName] = useState('')
  useEffect(() => {
    void trpc.vaults.list.query().then((vs) => {
      const name = vs.find((v) => v.id === ws.vaultId)?.name ?? 'Vault'
      setVaultName(name)
      document.title = name
    })
  }, [ws.vaultId])

  return (
    <Themed>
      <div className="app">
        <nav className="ribbon" aria-label="Ribbon">
          <IconButton label={`Toggle sidebar (${formatKeys('Mod-Shift-e')})`} onClick={() => sidebar.set({ open: !open })}>
            <PanelLeft size={18} />
          </IconButton>
          <IconButton label={`Open quick switcher (${formatKeys('Mod-o')})`} onClick={() => ui.openModal({ kind: 'switcher', purpose: 'open' })}>
            <Search size={18} />
          </IconButton>
          <IconButton label={`Open today's daily note (${formatKeys('Alt-d')})`} onClick={() => void openDailyNote()}>
            <CalendarDays size={18} />
          </IconButton>
          <IconButton label={`Open command palette (${formatKeys('Mod-p')})`} onClick={() => ui.openModal({ kind: 'palette' })}>
            <Command size={18} />
          </IconButton>
        </nav>
        {open && <Sidebar vaultName={vaultName} />}
        <Workspace />
        <StatusBar />
      </div>
    </Themed>
  )
}
