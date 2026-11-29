import { describe, expect, it } from 'vitest'
import type { NoteId, NoteMeta } from '../../shared'
import { childrenAt, flattenTree, pathKey, tagsOfSelection } from './tree'

const note = (id: string, tags: string[], modified: number): NoteMeta => ({
  id: id as NoteId, title: id, tags, created: modified, modified, size: 0,
})
const notes = [note('a', ['work', 'ideas'], 3), note('b', ['work'], 5), note('c', ['ideas', 'home'], 1), note('d', [], 4)]
const sort = { mode: 'modified', direction: 'desc' } as const

describe('tag tree', () => {
  it('root shows every tag and untagged notes', () => {
    const root = childrenAt(notes, [], [], sort)
    expect(root.tags.map((t) => t.name)).toEqual(['work', 'ideas', 'home'])
    expect(root.notes.map((n) => n.id)).toEqual(['d'])
  })

  it('inside a tag shows co-occurring tags and all its notes', () => {
    const work = childrenAt(notes, [], ['work'], sort)
    expect(work.tags.map((t) => t.name)).toEqual(['ideas'])
    expect(work.notes.map((n) => n.id)).toEqual(['b', 'a'])
    const deeper = childrenAt(notes, [], ['ideas', 'work'], sort)
    expect(deeper.tags).toEqual([])
    expect(deeper.notes.map((n) => n.id)).toEqual(['a'])
  })

  it('shows empty tag placeholders under their parent', () => {
    const tree = childrenAt(notes, [{ name: 'later', parent: ['work'] }], ['work'], sort)
    expect(tree.tags.map((t) => t.name)).toContain('later')
  })

  it('flattens expanded nodes in order', () => {
    const rows = flattenTree(notes, [], new Set([pathKey(['work'])]), sort)
    expect(rows.map((r) => (r.kind === 'tag' ? `#${r.item.path.join('>')}` : r.note.id))).toEqual([
      '#work', '#work>ideas', 'b', 'a', '#ideas', '#home', 'd',
    ])
  })

  it('selection tags combine paths', () => {
    expect(tagsOfSelection([{ kind: 'tag', path: ['work', 'ideas'] }, { kind: 'note', path: ['home'], noteId: 'c' as NoteId }])).toEqual(['work', 'ideas', 'home'])
  })
})
