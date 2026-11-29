import { DatabaseSync } from 'node:sqlite'
import zlib from 'node:zlib'
import { z } from 'zod'
import { historyKinds, type AttachmentId, type HistoryKind, type NoteId } from '../../shared'

/**
 * Per-vault SQLite database in `.notes/vault.db`.
 * Holds what does not belong inside the markdown files themselves:
 * the edit history, the trash index, attachment metadata and empty tag placeholders.
 */
export type Store = ReturnType<typeof openStore>

export type HistoryEntry = {
  readonly seq: number
  readonly ts: number
  readonly kind: HistoryKind
  readonly title: string
  readonly tags: string[]
  readonly size: number
}

const kindSchema = z.enum(historyKinds)
const tagsColumn = z.string().transform((s) => z.array(z.string()).parse(JSON.parse(s)))

const entryRow = z.object({
  seq: z.number(),
  ts: z.number(),
  kind: kindSchema,
  title: z.string(),
  tags: tagsColumn,
  size: z.number(),
})

const compress = (text: string) => zlib.brotliCompressSync(Buffer.from(text, 'utf8'))
const decompress = (blob: Uint8Array) => zlib.brotliDecompressSync(blob).toString('utf8')

export const openStore = (file: string) => {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS history (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      note_id TEXT NOT NULL,
      ts INTEGER NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      tags TEXT NOT NULL,
      size INTEGER NOT NULL,
      content BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS history_note ON history (note_id, seq);
    CREATE TABLE IF NOT EXISTS trash (
      note_id TEXT PRIMARY KEY,
      trashed_at INTEGER NOT NULL,
      title TEXT NOT NULL,
      tags TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL,
      created INTEGER NOT NULL,
      rel_path TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS empty_tags (
      name TEXT NOT NULL,
      parent TEXT NOT NULL,
      PRIMARY KEY (name, parent)
    );
  `)

  const insertHistory = db.prepare(
    'INSERT INTO history (note_id, ts, kind, title, tags, size, content) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
  const selectHistory = db.prepare(
    'SELECT seq, ts, kind, title, tags, size FROM history WHERE note_id = ? ORDER BY seq DESC',
  )
  const selectVersion = db.prepare('SELECT seq, ts, kind, title, tags, size, content FROM history WHERE note_id = ? AND seq = ?')
  const selectFirstTwo = db.prepare('SELECT kind, title, tags, size FROM history WHERE note_id = ? ORDER BY seq ASC LIMIT 2')

  const appendHistory = (e: {
    noteId: NoteId
    ts: number
    kind: HistoryKind
    title: string
    tags: ReadonlyArray<string>
    content: string
  }) => {
    insertHistory.run(e.noteId, e.ts, e.kind, e.title, JSON.stringify(e.tags), e.content.length, compress(e.content))
  }

  const listHistory = (noteId: NoteId): HistoryEntry[] => selectHistory.all(noteId).map((r) => entryRow.parse(r))

  const getVersion = (noteId: NoteId, seq: number) => {
    const row = selectVersion.get(noteId, seq)
    if (row === undefined) return { kind: 'notFound' } as const
    const parsed = entryRow.extend({ content: z.instanceof(Uint8Array) }).parse(row)
    return { kind: 'found', entry: parsed, content: decompress(parsed.content) } as const
  }

  /**
   * A note is pristine when its whole history is the single creation event, and that
   * event recorded an empty body. Any edit, rename or tag change appends an event, so a
   * note that was ever touched can never be pristine again.
   */
  const creationIfPristine = (noteId: NoteId) => {
    const rows = selectFirstTwo.all(noteId)
    if (rows.length !== 1) return { kind: 'touched' } as const
    const row = z.object({ kind: kindSchema, title: z.string(), tags: tagsColumn, size: z.number() }).parse(rows[0])
    if (row.kind !== 'created' || row.size !== 0) return { kind: 'touched' } as const
    return { kind: 'pristine', title: row.title, tags: row.tags } as const
  }

  const deleteHistory = db.prepare('DELETE FROM history WHERE note_id = ?')

  const trashInsert = db.prepare('INSERT OR REPLACE INTO trash (note_id, trashed_at, title, tags) VALUES (?, ?, ?, ?)')
  const trashDelete = db.prepare('DELETE FROM trash WHERE note_id = ?')
  const trashSelect = db.prepare('SELECT note_id, trashed_at, title, tags FROM trash ORDER BY trashed_at DESC')
  const trashRow = z.object({ note_id: z.string(), trashed_at: z.number(), title: z.string(), tags: tagsColumn })

  const trash = {
    add: (noteId: NoteId, title: string, tags: ReadonlyArray<string>, ts: number) =>
      void trashInsert.run(noteId, ts, title, JSON.stringify(tags)),
    remove: (noteId: NoteId) => void trashDelete.run(noteId),
    list: () =>
      trashSelect.all().map((r) => {
        const row = trashRow.parse(r)
        return { noteId: row.note_id as NoteId, trashedAt: row.trashed_at, title: row.title, tags: row.tags }
      }),
  }

  const attachmentInsert = db.prepare(
    'INSERT INTO attachments (id, name, mime, size, created, rel_path) VALUES (?, ?, ?, ?, ?, ?)',
  )
  const attachments = {
    add: (a: { id: AttachmentId; name: string; mime: string; size: number; created: number; relPath: string }) =>
      void attachmentInsert.run(a.id, a.name, a.mime, a.size, a.created, a.relPath),
  }

  const emptyTagRow = z.object({ name: z.string(), parent: tagsColumn })
  const emptyTagsSelect = db.prepare('SELECT name, parent FROM empty_tags')
  const emptyTagsInsert = db.prepare('INSERT OR IGNORE INTO empty_tags (name, parent) VALUES (?, ?)')
  const emptyTagsDeleteName = db.prepare('DELETE FROM empty_tags WHERE name = ?')
  const emptyTags = {
    list: () => emptyTagsSelect.all().map((r) => emptyTagRow.parse(r)),
    add: (name: string, parent: ReadonlyArray<string>) => void emptyTagsInsert.run(name, JSON.stringify(parent)),
    removeName: (name: string) => void emptyTagsDeleteName.run(name),
  }

  /** Runs `fn` inside one SQLite transaction. */
  const transaction = <T>(fn: () => T): T => {
    db.exec('BEGIN')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }

  const purgeNote = (noteId: NoteId) =>
    transaction(() => {
      deleteHistory.run(noteId)
      trashDelete.run(noteId)
    })

  return {
    appendHistory,
    listHistory,
    getVersion,
    creationIfPristine,
    purgeNote,
    trash,
    attachments,
    emptyTags,
    transaction,
    close: () => db.close(),
  }
}
