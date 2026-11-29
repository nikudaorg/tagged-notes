import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { initTRPC, TRPCError } from '@trpc/server'
import { z } from 'zod'
import {
  localDateSchema,
  noteIdSchema,
  tagSchema,
  titleSchema,
  vaultIdSchema,
  type VaultId,
} from '../../shared'
import { isInside, type Registry } from '../registry'
import { openVault, type Vault, type VaultEvent } from '../vault'

const t = initTRPC.create()

/** Titles end up inside `[[links]]`, so the characters that delimit links are not allowed. */
const noteTitleSchema = titleSchema.refine((s) => !/[\[\]|#^]/.test(s), 'Titles cannot contain [ ] | # ^')

export const createApi = (registry: Registry, fsRoot: string) => {
  const open = new Map<VaultId, Promise<Vault>>()

  const vaultFor = async (id: VaultId) => {
    const cached = open.get(id)
    if (cached !== undefined) return cached
    const entry = await registry.find(id)
    if (entry === undefined) throw new TRPCError({ code: 'NOT_FOUND', message: 'Vault not found' })
    const opening = openVault(entry.path)
    open.set(id, opening)
    opening.catch(() => open.delete(id))
    return opening
  }

  const inVault = z.object({ vaultId: vaultIdSchema })
  const withNote = inVault.extend({ id: noteIdSchema })
  const withNotes = inVault.extend({ ids: z.array(noteIdSchema).min(1) })

  const vaults = t.router({
    list: t.procedure.query(() => registry.list()),
    add: t.procedure
      .input(z.object({ name: z.string().trim().min(1), path: z.string().trim().min(1) }))
      .mutation(({ input }) => registry.add(input)),
    rename: t.procedure
      .input(inVault.extend({ name: z.string().trim().min(1) }))
      .mutation(({ input }) => registry.rename(input.vaultId, input.name)),
    /** Lists sub-folders so the client can offer a folder picker for new vaults. */
    browse: t.procedure.input(z.object({ path: z.string().optional() })).query(async ({ input }) => {
      const requested = path.resolve(input.path ?? (isInside(fsRoot, os.homedir()) ? os.homedir() : fsRoot))
      const dir = isInside(fsRoot, requested) ? requested : fsRoot
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
      return {
        path: dir,
        parent: dir === fsRoot || path.dirname(dir) === dir ? undefined : path.dirname(dir),
        folders: entries
          .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
          .map((e) => e.name)
          .sort((a, b) => a.localeCompare(b)),
      }
    }),
    remove: t.procedure.input(inVault).mutation(async ({ input }) => {
      const vault = open.get(input.vaultId)
      open.delete(input.vaultId)
      if (vault !== undefined) await (await vault).dispose()
      await registry.remove(input.vaultId)
    }),
  })

  const notes = t.router({
    list: t.procedure.input(inVault).query(async ({ input }) => {
      const v = await vaultFor(input.vaultId)
      return { notes: v.list(), emptyTags: v.emptyTags() }
    }),
    get: t.procedure.input(withNote).query(async ({ input }) => (await vaultFor(input.vaultId)).get(input.id)),
    search: t.procedure
      .input(inVault.extend({ query: z.string() }))
      .query(async ({ input }) => (await vaultFor(input.vaultId)).search(input.query)),
    backlinks: t.procedure.input(withNote).query(async ({ input }) => (await vaultFor(input.vaultId)).backlinks(input.id)),
    create: t.procedure
      .input(inVault.extend({ title: noteTitleSchema.optional(), tags: z.array(tagSchema), body: z.string().default('') }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).create({ title: input.title, tags: input.tags, body: input.body })),
    daily: t.procedure
      .input(inVault.extend({ date: localDateSchema }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).daily(input.date)),
    save: t.procedure
      .input(withNote.extend({ body: z.string(), origin: z.string() }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).save(input.id, input.body, input.origin)),
    rename: t.procedure
      .input(withNote.extend({ title: noteTitleSchema }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).rename(input.id, input.title)),
    setTags: t.procedure
      .input(withNote.extend({ tags: z.array(tagSchema) }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).setTags(input.id, input.tags)),
    retag: t.procedure
      .input(withNotes.extend({ add: z.array(tagSchema), remove: z.array(tagSchema) }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).retag(input.ids, input.add, input.remove)),
    duplicate: t.procedure
      .input(withNotes.extend({ extraTags: z.array(tagSchema) }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).duplicate(input.ids, input.extraTags)),
    deleteOrTrash: t.procedure
      .input(withNotes)
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).deleteOrTrash(input.ids)),
  })

  const tags = t.router({
    rename: t.procedure
      .input(inVault.extend({ from: tagSchema, to: tagSchema }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).renameTag(input.from, input.to)),
    remove: t.procedure
      .input(inVault.extend({ tag: tagSchema, scope: z.array(tagSchema) }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).removeTagEverywhere(input.tag, input.scope)),
    addEmpty: t.procedure
      .input(inVault.extend({ name: tagSchema, parent: z.array(tagSchema) }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).addEmptyTag(input.name, input.parent)),
  })

  const history = t.router({
    list: t.procedure.input(withNote).query(async ({ input }) => (await vaultFor(input.vaultId)).history(input.id)),
    version: t.procedure
      .input(withNote.extend({ seq: z.number().int() }))
      .query(async ({ input }) => {
        const v = (await vaultFor(input.vaultId)).version(input.id, input.seq)
        return v.kind === 'found' ? ({ kind: 'found', content: v.content, title: v.entry.title, tags: v.entry.tags, ts: v.entry.ts } as const) : v
      }),
    restore: t.procedure
      .input(withNote.extend({ seq: z.number().int() }))
      .mutation(async ({ input }) => (await vaultFor(input.vaultId)).restoreVersion(input.id, input.seq)),
  })

  const trash = t.router({
    list: t.procedure.input(inVault).query(async ({ input }) => (await vaultFor(input.vaultId)).trashList()),
    restore: t.procedure.input(withNote).mutation(async ({ input }) => (await vaultFor(input.vaultId)).restoreFromTrash(input.id)),
    purge: t.procedure.input(withNotes).mutation(async ({ input }) => (await vaultFor(input.vaultId)).purge(input.ids)),
  })

  const events = t.procedure.input(inVault).subscription(async function* ({ input, signal }) {
    const vault = await vaultFor(input.vaultId)
    const buffer: VaultEvent[] = []
    let wake: (() => void) | undefined
    const unsubscribe = vault.subscribe((e) => {
      buffer.push(e)
      wake?.()
    })
    try {
      yield { kind: 'ready' } as const
      while (signal?.aborted !== true) {
        const next = buffer.shift()
        if (next !== undefined) {
          yield next
          continue
        }
        await new Promise<void>((resolve) => {
          wake = resolve
          signal?.addEventListener('abort', () => resolve(), { once: true })
        })
        wake = undefined
      }
    } finally {
      unsubscribe()
    }
  })

  const router = t.router({ vaults, notes, tags, history, trash, events })
  return { router, vaultFor }
}

export type AppRouter = ReturnType<typeof createApi>['router']
