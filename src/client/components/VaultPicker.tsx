import { ChevronUp, Folder, FolderOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { trpc, type RouterOutputs } from '../api'
import { vaultUrl } from '../state'

type Vaults = RouterOutputs['vaults']['list']
type Browse = RouterOutputs['vaults']['browse']

/** Shown when a window has no vault: pick one, open a folder, or create a new vault. */
export function VaultPicker() {
  const [vaults, setVaults] = useState<Vaults | undefined>()
  const [name, setName] = useState('')
  const [browse, setBrowse] = useState<Browse | undefined>()
  const [path, setPath] = useState('')
  const [error, setError] = useState<string | undefined>()

  const load = () => void trpc.vaults.list.query().then(setVaults)
  useEffect(load, [])
  const go = (p?: string) =>
    void trpc.vaults.browse.query(p === undefined ? {} : { path: p }).then((b) => {
      setBrowse(b)
      setPath(b.path)
    })
  useEffect(() => go(), [])

  const create = async (target: string, vaultName: string) => {
    setError(undefined)
    try {
      const v = await trpc.vaults.add.mutate({ name: vaultName, path: target })
      localStorage.setItem('lastVault', v.id)
      location.href = vaultUrl(v.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const folderName = path.split('/').filter(Boolean).pop() ?? ''

  return (
    <div className="vault-picker">
      <div className="vault-picker-card">
        <section className="vault-list-section">
          <h1>Vaults</h1>
          {vaults?.length === 0 && <p className="panel-empty">No vaults yet. A vault is a folder of markdown files on this computer.</p>}
          <ul className="vault-list">
            {vaults?.map((v) => (
              <li key={v.id} className="vault-list-item">
                <a
                  href={vaultUrl(v.id)}
                  onClick={() => localStorage.setItem('lastVault', v.id)}
                  className="vault-link"
                >
                  <span className="vault-link-name">{v.name}</span>
                  <span className="vault-link-path">{v.path}</span>
                </a>
                <button
                  type="button"
                  className="button mod-small"
                  onClick={() => void trpc.vaults.remove.mutate({ vaultId: v.id }).then(load)}
                  title="Remove from this list. Files stay on disk."
                >
                  Remove from list
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="vault-create-section">
          <h2>Create or open a vault</h2>
          <p className="setting-desc">
            Pick a folder. Notes are saved there as plain <code>.md</code> files; history, trash and attachments go into a hidden <code>.notes</code> folder inside it.
          </p>
          <div className="folder-browser">
            <div className="folder-path">
              <button type="button" className="icon-button" aria-label="Parent folder" disabled={browse?.parent === undefined} onClick={() => browse?.parent !== undefined && go(browse.parent)}>
                <ChevronUp size={16} />
              </button>
              <input
                value={path}
                onChange={(e) => setPath(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && go(path)}
                aria-label="Folder path"
              />
            </div>
            <ul className="folder-list">
              {browse?.folders.map((f) => (
                <li key={f}>
                  <button type="button" onClick={() => go(`${browse.path}/${f}`)}>
                    <Folder size={14} /> {f}
                  </button>
                </li>
              ))}
              {browse?.folders.length === 0 && <li className="panel-empty">No sub-folders.</li>}
            </ul>
          </div>
          <div className="vault-create-row">
            <button type="button" className="button" onClick={() => void create(path, folderName || 'Vault')}>
              <FolderOpen size={14} /> Open this folder as vault
            </button>
          </div>
          <div className="vault-create-row">
            <input placeholder="New vault name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New vault name" />
            <button type="button" className="button mod-cta" disabled={name.trim() === ''} onClick={() => void create(`${path}/${name.trim()}`, name.trim())}>
              Create here
            </button>
          </div>
          {error !== undefined && <p className="form-error">{error}</p>}
        </section>
      </div>
    </div>
  )
}
