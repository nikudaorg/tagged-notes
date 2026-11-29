import fs from 'node:fs'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { fetchRequestHandler } from '@trpc/server/adapters/fetch'
import { Hono, type Context } from 'hono'
import { getMimeType } from 'hono/utils/mime'
import { vaultIdSchema } from '../shared'
import { createApi } from './api'
import { config } from './config'
import { createRegistry } from './registry'

const registry = createRegistry(config.configDir, config.fsRoot)
const api = createApi(registry, config.fsRoot)
const app = new Hono()

/** Only answer requests addressed to this machine, which defeats DNS-rebinding attacks. */
const allowedHosts = new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`])
app.use('*', async (c, next) => {
  const host = c.req.header('host') ?? ''
  if (!allowedHosts.has(host) && !host.startsWith('localhost:') && !host.startsWith('127.0.0.1:')) {
    return c.text('Forbidden host', 403)
  }
  return next()
})

/**
 * State-changing requests must carry a custom header. Browsers refuse to attach one
 * cross-origin without a CORS preflight, which this server never approves.
 */
app.use('/api/*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.header('x-notes-app') !== '1') return c.text('Missing app header', 403)
  return next()
})

app.all('/api/trpc/*', (c) =>
  fetchRequestHandler({ endpoint: '/api/trpc', req: c.req.raw, router: api.router }),
)

app.post('/api/v/:vaultId/attach', async (c) => {
  const vaultId = vaultIdSchema.parse(c.req.param('vaultId'))
  const vault = await api.vaultFor(vaultId)
  // Buffer the body before parsing: parsing multipart straight from the request stream
  // can throw outside the request's promise chain and take the whole server down.
  const body = await c.req.arrayBuffer()
  const form = await new Response(body, { headers: { 'content-type': c.req.header('content-type') ?? '' } }).formData()
  const files = form.getAll('file').filter((f): f is File => typeof f !== 'string')
  const saved = []
  for (const file of files) {
    saved.push(await vault.attach({ name: file.name, mime: file.type || 'application/octet-stream', data: new Uint8Array(await file.arrayBuffer()) }))
  }
  return c.json(saved)
})

const serveVaultFile = (route: 'file' | 'attachment', relPrefix: string) => async (c: Context) => {
  const vaultId = vaultIdSchema.parse(c.req.param('vaultId'))
  const vault = await api.vaultFor(vaultId)
  const prefix = `/api/v/${vaultId}/${route}/`
  const rel = relPrefix + decodeURIComponent(new URL(c.req.url).pathname.slice(prefix.length))
  const resolved = vault.resolveServable(rel)
  if (resolved.kind === 'forbidden') return c.text('Forbidden', 403)
  const stat = await fs.promises.stat(resolved.path).catch(() => undefined)
  if (stat === undefined || !stat.isFile()) return c.text('Not found', 404)
  const stream = fs.createReadStream(resolved.path)
  return new Response(stream as unknown as ReadableStream, {
    headers: {
      'content-type': getMimeType(resolved.path) ?? 'application/octet-stream',
      'content-length': String(stat.size),
      'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      ...(/^(text\/html|image\/svg|application\/xml|text\/xml)/.test(getMimeType(resolved.path) ?? '')
        ? { 'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:" }
        : {}),
    },
  })
}

app.get('/api/v/:vaultId/file/*', serveVaultFile('file', ''))
app.get('/api/v/:vaultId/attachment/*', serveVaultFile('attachment', '.notes/attachments/'))

if (fs.existsSync(config.staticDir)) {
  const root = path.relative(process.cwd(), config.staticDir)
  app.use('/*', serveStatic({ root }))
  app.get('*', serveStatic({ root, path: 'index.html' }))
} else {
  app.get('/', (c) => c.text('Client not built. Run `pnpm dev` and open the Vite URL, or `pnpm start`.'))
}

serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  console.log(`Notes running at http://localhost:${info.port}`)
})
