import { createTRPCClient, httpBatchLink, httpSubscriptionLink, splitLink } from '@trpc/client'
import type { inferRouterOutputs } from '@trpc/server'
import type { AppRouter } from '../../server/api'
import type { VaultId } from '../../shared'

export type RouterOutputs = inferRouterOutputs<AppRouter>

/** Path the app is served under: `/` locally, a longer prefix behind a reverse proxy. */
export const appBase = import.meta.env.BASE_URL
const apiBase = `${appBase}api`

/** Identifies this window so it can tell its own saves apart from other windows' saves. */
export const clientId = crypto.randomUUID()

export const trpc = createTRPCClient<AppRouter>({
  links: [
    splitLink({
      condition: (op) => op.type === 'subscription',
      true: httpSubscriptionLink({ url: `${apiBase}/trpc` }),
      false: httpBatchLink({ url: `${apiBase}/trpc`, headers: { 'x-notes-app': '1' } }),
    }),
  ],
})

export type UploadedFile = { id: string; name: string; mime: string; relPath: string }

export const uploadFiles = async (vaultId: VaultId, files: ReadonlyArray<File>): Promise<UploadedFile[]> => {
  const form = new FormData()
  for (const f of files) form.append('file', f, f.name)
  const res = await fetch(`${apiBase}/v/${vaultId}/attach`, { method: 'POST', body: form, headers: { 'x-notes-app': '1' } })
  if (!res.ok) throw new Error(`Upload failed: ${res.status} ${await res.text()}`)
  return (await res.json()) as UploadedFile[]
}

/** URL for a vault-relative path such as `.notes/attachments/<id>/photo.png`. */
export const fileUrl = (vaultId: VaultId, relPath: string) => {
  const encode = (p: string) => p.split('/').map(encodeURIComponent).join('/')
  // Attachments get their own route so URLs never contain a hidden `.notes` segment,
  // which reverse proxies commonly refuse to serve.
  const attachment = /^\.notes\/attachments\/(.+)$/.exec(relPath)
  return attachment?.[1] !== undefined
    ? `${apiBase}/v/${vaultId}/attachment/${encode(attachment[1])}`
    : `${apiBase}/v/${vaultId}/file/${encode(relPath)}`
}

/** URLs of vault files start with this, so embeds can be restricted to them. */
export const vaultFilePrefix = `${apiBase}/v/`
