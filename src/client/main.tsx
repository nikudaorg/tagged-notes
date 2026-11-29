import { createRoot } from 'react-dom/client'
import { appBase, trpc } from './api'
import { installGlobalKeys } from './commands'
import { App, Themed } from './components/App'
import { VaultPicker } from './components/VaultPicker'
import { session, startWorkspace, vaultUrl } from './state'
import 'katex/dist/katex.min.css'
import './styles/app.css'

if ('serviceWorker' in navigator) void navigator.serviceWorker.register(`${appBase}sw.js`).catch(() => undefined)

const container = document.getElementById('root') as HTMLElement
const root = createRoot(container, {
  onUncaughtError: (error) => {
    // Show the failure instead of a blank window. Notes on disk are unaffected.
    console.error(error)
    const pre = document.createElement('pre')
    pre.className = 'fatal-error'
    pre.textContent = `Something broke. Reload the window to continue.\n\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`
    document.body.replaceChildren(pre)
  },
})
const wantsPicker = new URLSearchParams(location.search).has('vaults')

const boot = async () => {
  if (session.vaultId === undefined) {
    const last = localStorage.getItem('lastVault')
    const vaults = await trpc.vaults.list.query()
    // Reopen the last vault; with exactly one vault there is nothing to choose.
    const lastVault = vaults.find((v) => v.id === last) ?? (vaults.length === 1 ? vaults[0] : undefined)
    if (!wantsPicker && lastVault !== undefined) {
      location.replace(vaultUrl(lastVault.id))
      return
    }
    root.render(
      <Themed>
        <VaultPicker />
      </Themed>,
    )
    return
  }
  localStorage.setItem('lastVault', session.vaultId)
  const ws = startWorkspace(session.vaultId, session.openNote)
  installGlobalKeys()
  if (session.openNote !== undefined) history.replaceState(null, '', vaultUrl(session.vaultId))
  root.render(<App ws={ws} />)
}

void boot()
