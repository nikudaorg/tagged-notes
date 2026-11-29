import { appBase } from '../api'
import { noteIdSchema, vaultIdSchema, type NoteId, type VaultId } from '../../shared'

/** What this window was opened for, read once from the URL. A window is bound to one vault. */
const params = new URLSearchParams(location.search)
const vault = vaultIdSchema.safeParse(params.get('vault'))
const open = noteIdSchema.safeParse(params.get('open'))

export const session: { readonly vaultId: VaultId | undefined; readonly openNote: NoteId | undefined } = {
  vaultId: vault.success ? vault.data : undefined,
  openNote: open.success ? open.data : undefined,
}

export const vaultUrl = (vaultId: VaultId, openNote?: NoteId) =>
  `${appBase}?vault=${vaultId}${openNote === undefined ? '' : `&open=${openNote}`}`
