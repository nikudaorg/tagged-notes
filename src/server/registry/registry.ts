import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { vaultIdSchema, type VaultId } from '../../shared'
import { randomId } from '../vault'

const vaultEntrySchema = z.object({
  id: vaultIdSchema,
  name: z.string().min(1),
  path: z.string().min(1),
})
export type VaultEntry = z.infer<typeof vaultEntrySchema>

const registryFileSchema = z.object({ vaults: z.array(vaultEntrySchema) })

export type Registry = ReturnType<typeof createRegistry>

export const isInside = (root: string, target: string) => {
  const rel = path.relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** The list of known vaults, persisted as JSON in the config directory. */
export const createRegistry = (configDir: string, fsRoot: string) => {
  const file = path.join(configDir, 'vaults.json')

  const read = async (): Promise<VaultEntry[]> => {
    const text = await fs.readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return '{"vaults":[]}'
      throw e
    })
    return registryFileSchema.parse(JSON.parse(text)).vaults
  }

  const write = async (vaults: VaultEntry[]) => {
    await fs.mkdir(configDir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    await fs.writeFile(tmp, JSON.stringify({ vaults }, null, 2))
    await fs.rename(tmp, file)
  }

  const list = read

  const find = async (id: VaultId) => (await read()).find((v) => v.id === id)

  /** Registers a directory as a vault, creating it when missing. Opening the same path twice returns the existing entry. */
  const add = async (input: { name: string; path: string }) => {
    const resolved = path.resolve(input.path.replace(/^~(?=$|\/)/, os.homedir()))
    if (!isInside(fsRoot, resolved)) throw new Error(`Vaults must be inside ${fsRoot}`)
    const vaults = await read()
    const existing = vaults.find((v) => v.path === resolved)
    if (existing) return existing
    await fs.mkdir(resolved, { recursive: true })
    const entry: VaultEntry = { id: vaultIdSchema.parse(randomId()), name: input.name, path: resolved }
    await write([...vaults, entry])
    return entry
  }

  const rename = async (id: VaultId, name: string) => {
    const vaults = await read()
    await write(vaults.map((v) => (v.id === id ? { ...v, name } : v)))
  }

  /** Forgets a vault. Its files stay on disk. */
  const remove = async (id: VaultId) => {
    await write((await read()).filter((v) => v.id !== id))
  }

  return { list, find, add, rename, remove }
}
