import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openVault, type Vault } from './vault'

let root: string
let vault: Vault

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const read = (name: string) => fs.readFile(path.join(root, name), 'utf8')

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-vault-'))
  vault = await openVault(root)
})

afterEach(async () => {
  await vault.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

describe('notes are real markdown files', () => {
  it('writes frontmatter with id, created date and tags', async () => {
    const note = await vault.create({ title: 'Hello', tags: ['work', 'ideas'], body: 'Some *text*' })
    const text = await read('Hello.md')
    expect(text).toContain(`id: ${note.id}`)
    expect(text).toContain('tags: [ work, ideas ]')
    expect(text).toMatch(/created: \d{4}-\d{2}-\d{2}T/)
    expect(text.endsWith('---\nSome *text*')).toBe(true)
  })

  it('gives new notes unique default names', async () => {
    const a = await vault.create({ title: undefined, tags: [], body: '' })
    const b = await vault.create({ title: undefined, tags: [], body: '' })
    expect([a.title, b.title]).toEqual(['Untitled', 'Untitled 1'])
  })

  it('picks up files created outside the app and keeps their timestamps', async () => {
    await fs.writeFile(path.join(root, 'outside.md'), '# Outside\n')
    const past = new Date('2020-01-01T00:00:00Z')
    await fs.utimes(path.join(root, 'outside.md'), past, past)
    await vault.dispose()
    vault = await openVault(root)
    const note = vault.list().find((n) => n.title === 'outside')
    expect(note).toBeDefined()
    expect(note?.modified).toBe(past.getTime())
    expect(await read('outside.md')).toContain(`id: ${note?.id}`)
  })

  it('records external edits in history', async () => {
    const note = await vault.create({ title: 'Ext', tags: [], body: 'one' })
    const text = await read('Ext.md')
    await fs.writeFile(path.join(root, 'Ext.md'), text.replace('one', 'two'))
    await wait(400)
    const got = vault.get(note.id)
    expect(got.kind === 'found' && got.body).toBe('two')
    expect(vault.history(note.id).map((h) => h.kind)).toEqual(['external', 'created'])
  })
})

describe('history', () => {
  it('keeps every version and restoring appends instead of removing', async () => {
    const note = await vault.create({ title: 'H', tags: [], body: 'v1' })
    await vault.save(note.id, 'v2', 'test')
    await vault.save(note.id, 'v3', 'test')
    const first = vault.history(note.id).at(-1)
    expect(first?.kind).toBe('created')
    const result = await vault.restoreVersion(note.id, first?.seq ?? -1)
    expect(result.kind).toBe('restored')
    const entries = vault.history(note.id)
    expect(entries.map((e) => e.kind)).toEqual(['restored', 'edited', 'edited', 'created'])
    const got = vault.get(note.id)
    expect(got.kind === 'found' && got.body).toBe('v1')
  })

  it('does not record saves that change nothing', async () => {
    const note = await vault.create({ title: 'Same', tags: [], body: 'x' })
    await vault.save(note.id, 'x', 'test')
    expect(vault.history(note.id)).toHaveLength(1)
  })
})

describe('delete key: trash versus permanent deletion', () => {
  const outcome = async (id: Parameters<Vault['deleteOrTrash']>[0][number]) => (await vault.deleteOrTrash([id]))[0]?.outcome

  it('permanently deletes an untouched default note', async () => {
    const note = await vault.create({ title: undefined, tags: ['work'], body: '' })
    expect(await outcome(note.id)).toBe('deleted')
    expect(vault.trashList()).toHaveLength(0)
    await expect(fs.stat(path.join(root, 'Untitled.md'))).rejects.toThrow()
  })

  it('trashes a note that has text', async () => {
    const note = await vault.create({ title: undefined, tags: [], body: '' })
    await vault.save(note.id, 'hi', 'test')
    expect(await outcome(note.id)).toBe('trashed')
  })

  it('trashes a note whose text was typed and then erased', async () => {
    const note = await vault.create({ title: undefined, tags: [], body: '' })
    await vault.save(note.id, 'hi', 'test')
    await vault.save(note.id, '', 'test')
    expect(await outcome(note.id)).toBe('trashed')
  })

  it('trashes a renamed empty note, even if renamed back', async () => {
    const note = await vault.create({ title: undefined, tags: [], body: '' })
    await vault.rename(note.id, 'Plan')
    await vault.rename(note.id, 'Untitled')
    expect(await outcome(note.id)).toBe('trashed')
  })

  it('trashes an empty note whose tags changed', async () => {
    const note = await vault.create({ title: undefined, tags: [], body: '' })
    await vault.setTags(note.id, ['x'])
    expect(await outcome(note.id)).toBe('trashed')
  })

  it('trashes a note created with content (duplicates, imports)', async () => {
    const note = await vault.create({ title: 'Imported', tags: [], body: 'content' })
    const [copy] = await vault.duplicate([note.id], [])
    expect(await outcome(note.id)).toBe('trashed')
    expect(copy && (await outcome(copy.id))).toBe('trashed')
  })

  it('trashes a default note that was edited on disk but not yet noticed by the watcher', async () => {
    const note = await vault.create({ title: undefined, tags: [], body: '' })
    const text = await read('Untitled.md')
    await fs.writeFile(path.join(root, 'Untitled.md'), `${text}typed elsewhere`)
    expect(await outcome(note.id)).toBe('trashed')
  })

  it('keeps an untouched note pristine across restarts', async () => {
    const note = await vault.create({ title: undefined, tags: [], body: '' })
    await vault.dispose()
    vault = await openVault(root)
    expect(await outcome(note.id)).toBe('deleted')
  })

  it('restores trashed notes with their history intact', async () => {
    const note = await vault.create({ title: 'Keep', tags: ['a'], body: 'text' })
    await vault.deleteOrTrash([note.id])
    expect(vault.list()).toHaveLength(0)
    const restored = await vault.restoreFromTrash(note.id)
    expect(restored.title).toBe('Keep')
    expect(restored.tags).toEqual(['a'])
    expect(vault.history(note.id).map((h) => h.kind)).toEqual(['untrashed', 'created'])
  })
})

describe('tags and links', () => {
  it('duplicates keep their tags and gain the selected ones', async () => {
    const note = await vault.create({ title: 'Doc', tags: ['a'], body: 'x' })
    const [copy] = await vault.duplicate([note.id], ['b', 'a'])
    expect(copy?.title).toBe('Doc copy')
    expect(copy?.tags).toEqual(['a', 'b'])
  })

  it('renaming a note rewrites links to it', async () => {
    const target = await vault.create({ title: 'Target', tags: [], body: '' })
    const linker = await vault.create({ title: 'Linker', tags: [], body: 'see [[Target]] and [[target#part|this]]' })
    const result = await vault.rename(target.id, 'New name')
    expect(result.linksUpdated).toBe(1)
    const got = vault.get(linker.id)
    expect(got.kind === 'found' && got.body).toBe('see [[New name]] and [[New name#part|this]]')
    expect(await read('New name.md')).toContain(`id: ${target.id}`)
  })

  it('daily note is reused for the same date', async () => {
    const a = await vault.daily('2026-11-29')
    const b = await vault.daily('2026-11-29')
    expect(a.id).toBe(b.id)
    expect(a.tags).toEqual(['daily'])
  })

  it('search matches all terms and tag filters', async () => {
    await vault.create({ title: 'Alpha', tags: ['x'], body: 'quick brown fox' })
    await vault.create({ title: 'Beta', tags: [], body: 'quick red fox' })
    expect(vault.search('quick fox').map((r) => r.note.title).sort()).toEqual(['Alpha', 'Beta'])
    expect(vault.search('quick tag:x').map((r) => r.note.title)).toEqual(['Alpha'])
  })
})
