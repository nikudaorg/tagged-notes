import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'

/**
 * The only place that reads process.env.
 * Defaults are product decisions: the app listens on localhost:4317 and keeps its
 * vault list in ~/.config/notes-app unless told otherwise.
 */
const envSchema = z.object({
  NOTES_PORT: z.coerce.number().int().min(1).max(65535).default(4317),
  NOTES_CONFIG_DIR: z.string().min(1).default(path.join(os.homedir(), '.config', 'notes-app')),
  /** Vaults may only be created inside this folder, and the folder picker cannot leave it. */
  NOTES_FS_ROOT: z.string().min(1).default(os.homedir()),
  NOTES_STATIC_DIR: z.string().min(1).default(path.resolve(import.meta.dirname, '../../../dist/client')),
})

const env = envSchema.parse(process.env)

export const config = Object.freeze({
  host: '127.0.0.1',
  port: env.NOTES_PORT,
  configDir: path.resolve(env.NOTES_CONFIG_DIR),
  staticDir: path.resolve(env.NOTES_STATIC_DIR),
  fsRoot: path.resolve(env.NOTES_FS_ROOT),
})
