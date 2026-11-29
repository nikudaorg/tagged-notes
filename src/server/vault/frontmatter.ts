import YAML from 'yaml'
import { z } from 'zod'
import { noteIdSchema, normalizeTags, type NoteId } from '../../shared'

/** What the app owns inside a note file's frontmatter. Unknown keys are carried along untouched. */
export type NoteHeader = {
  readonly id: NoteId
  readonly created: number
  readonly tags: ReadonlyArray<string>
  /** Only present when the title cannot be derived from the file name. */
  readonly title: string | undefined
  readonly extra: Readonly<Record<string, unknown>>
}

const fencePattern = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

const looseHeaderSchema = z.object({
  id: z.unknown().optional(),
  created: z.unknown().optional(),
  tags: z.unknown().optional(),
  title: z.unknown().optional(),
})

const tagsField = z
  .union([z.array(z.union([z.string(), z.number()])), z.string(), z.null()])
  .transform((v) => (v === null ? [] : typeof v === 'string' ? v.split(',') : v.map(String)))
  .transform((v) => normalizeTags(v.map((t) => t.replace(/^#/, ''))))

const createdField = z.union([z.string(), z.date(), z.number()]).transform((v) => new Date(v).getTime())

export type ParsedFile =
  | {
      readonly kind: 'parsed'
      readonly id: NoteId | undefined
      readonly created: number | undefined
      readonly tags: string[]
      readonly title: string | undefined
      readonly extra: Record<string, unknown>
      readonly body: string
    }
  | { readonly kind: 'invalidFrontmatter'; readonly message: string }

/** Splits a markdown file into the app's header fields, foreign frontmatter keys and the body. */
export const parseNoteFile = (text: string): ParsedFile => {
  const match = fencePattern.exec(text)
  if (match === null) return { kind: 'parsed', id: undefined, created: undefined, tags: [], title: undefined, extra: {}, body: text }

  let data: unknown
  try {
    data = YAML.parse(match[1] ?? '') ?? {}
  } catch (e) {
    return { kind: 'invalidFrontmatter', message: String(e) }
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { kind: 'invalidFrontmatter', message: 'frontmatter is not a mapping' }
  }
  const loose = looseHeaderSchema.parse(data)
  const { id: _id, created: _created, tags: _tags, title: _title, ...extra } = data as Record<string, unknown>

  const id = noteIdSchema.safeParse(loose.id)
  const created = createdField.safeParse(loose.created)
  const tags = tagsField.safeParse(loose.tags ?? null)
  const title = z.string().min(1).safeParse(loose.title)

  return {
    kind: 'parsed',
    id: id.success ? id.data : undefined,
    created: created.success && Number.isFinite(created.data) ? created.data : undefined,
    tags: tags.success ? tags.data : [],
    title: title.success ? title.data : undefined,
    // Keys we could not interpret are kept so nothing the user wrote is lost.
    extra: {
      ...extra,
      ...(loose.id !== undefined && !id.success ? { originalId: loose.id } : {}),
      ...(loose.tags !== undefined && !tags.success ? { originalTags: loose.tags } : {}),
      ...(loose.created !== undefined && !created.success ? { originalCreated: loose.created } : {}),
    },
    body: text.slice(match[0].length),
  }
}

export const serializeNoteFile = (header: NoteHeader, body: string): string => {
  const doc = new YAML.Document({
    id: header.id,
    ...(header.title !== undefined ? { title: header.title } : {}),
    created: new Date(header.created).toISOString(),
    tags: [...header.tags],
    ...header.extra,
  })
  const tagsNode = doc.get('tags', true)
  if (YAML.isSeq(tagsNode)) tagsNode.flow = true
  return `---\n${doc.toString({ lineWidth: 0 })}---\n${body}`
}
