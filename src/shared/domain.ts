import { z } from 'zod'

export const noteIdSchema = z
  .string()
  .regex(/^[a-z0-9]{12}$/)
  .brand<'NoteId'>()
export type NoteId = z.infer<typeof noteIdSchema>

export const vaultIdSchema = z
  .string()
  .regex(/^[a-z0-9]{12}$/)
  .brand<'VaultId'>()
export type VaultId = z.infer<typeof vaultIdSchema>

export const attachmentIdSchema = z
  .string()
  .regex(/^[a-z0-9]{12}$/)
  .brand<'AttachmentId'>()
export type AttachmentId = z.infer<typeof attachmentIdSchema>

/** Tags are free-form labels. Commas and line breaks would break frontmatter lists and tag inputs. */
export const tagSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^,\n\r]+$/)
export type Tag = z.infer<typeof tagSchema>

export const titleSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\n\r]+$/)

export const noteMetaSchema = z.object({
  id: noteIdSchema,
  title: z.string(),
  tags: z.array(z.string()),
  created: z.number(),
  modified: z.number(),
  size: z.number(),
})
export type NoteMeta = z.infer<typeof noteMetaSchema>

export const historyKinds = ['created', 'edited', 'renamed', 'tagged', 'restored', 'external', 'linksUpdated', 'untrashed'] as const
export type HistoryKind = (typeof historyKinds)[number]

export const sortModes = ['modified', 'created', 'name'] as const
export type SortMode = (typeof sortModes)[number]

export const dailyTag = 'daily'
export const untitledBase = 'Untitled'

/** `YYYY-MM-DD`, provided by the client so the date follows the user's local day. */
export const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const normalizeTags = (tags: ReadonlyArray<string>): string[] => {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of tags) {
    const tag = raw.trim()
    if (tag === '' || seen.has(tag)) continue
    seen.add(tag)
    result.push(tag)
  }
  return result
}

/** Picks the first free name among `base`, `base 1`, `base 2`, ... */
export const uniqueName = (base: string, taken: (name: string) => boolean): string => {
  if (!taken(base)) return base
  for (let n = 1; ; n++) {
    const candidate = `${base} ${n}`
    if (!taken(candidate)) return candidate
  }
}
