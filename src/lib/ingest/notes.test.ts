import { chmod, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { listVaultNotes, readVaultNote, readVaultNotes } from './notes'

const ROOT = path.join(__dirname, '__fixtures__', 'vault', 'Software')
const rel = (p: string) => path.relative(ROOT, p)

beforeAll(async () => {
  const noon = new Date(2026, 8, 10, 12, 0, 0)
  await utimes(path.join(ROOT, 'Gadget Two/Session Notes/Session_001_Notes.md'), noon, noon)
})

describe('listVaultNotes', () => {
  it('lists top-level markdown in each project Session Notes folder, skipping README, subfolders and _ projects', async () => {
    expect((await listVaultNotes(ROOT)).map(rel)).toEqual([
      'Gadget Two/Session Notes/Session_001_Notes.md',
      'Widget/Session Notes/2026-08-15 Fake retro.md',
      'Widget/Session Notes/Session_001_Notes.md',
      'Widget/Session Notes/Session_002_Notes.md',
    ])
  })

  it('returns [] for a missing root', async () => {
    expect(await listVaultNotes(path.join(ROOT, 'nope'))).toEqual([])
  })
})

describe('readVaultNote', () => {
  it('takes the date from the note header and title from the first heading', async () => {
    const file = path.join(ROOT, 'Widget/Session Notes/Session_001_Notes.md')
    expect(await readVaultNote(file)).toEqual({
      project: 'Widget',
      path: file,
      date: '2026-06-05',
      title: 'Session 001 Notes — Widget',
      text: '# Session 001 Notes — Widget\n\n**Date:** 2026-06-05\n\n---\n\nBuilt a fake button.',
    })
  })

  it('prefers frontmatter date and title, and strips frontmatter from text', async () => {
    const note = await readVaultNote(path.join(ROOT, 'Widget/Session Notes/Session_002_Notes.md'))
    expect(note.date).toBe('2026-07-01')
    expect(note.title).toBe('Fake frontmatter title')
    expect(note.text.startsWith('# Session 002 heading')).toBe(true)
    expect(note.text).not.toContain('name: session-002-notes')
  })

  it('uses a filename date over body dates and the filename as a fallback title', async () => {
    const note = await readVaultNote(path.join(ROOT, 'Widget/Session Notes/2026-08-15 Fake retro.md'))
    expect(note.date).toBe('2026-08-15')
    expect(note.title).toBe('2026-08-15 Fake retro')
  })

  it('falls back to the file mtime as a local date', async () => {
    const note = await readVaultNote(path.join(ROOT, 'Gadget Two/Session Notes/Session_001_Notes.md'))
    expect(note).toMatchObject({ project: 'Gadget Two', date: '2026-09-10', title: 'Session 001 Notes — Gadget Two' })
  })
})

describe('readVaultNotes', () => {
  it('reads every listed note', async () => {
    const notes = await readVaultNotes(ROOT)
    expect(notes.map((n) => [n.project, n.date])).toEqual([
      ['Gadget Two', '2026-09-10'],
      ['Widget', '2026-08-15'],
      ['Widget', '2026-06-05'],
      ['Widget', '2026-07-01'],
    ])
  })
})

describe('readVaultNote date validation', () => {
  let tmp: string | undefined
  afterEach(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true })
    tmp = undefined
  })
  async function note(name: string, body: string) {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'cahoots-notes-'))
    const dir = path.join(tmp, 'Proj', 'Session Notes')
    await mkdir(dir, { recursive: true })
    const file = path.join(dir, name)
    await writeFile(file, body)
    const mtime = new Date(2026, 4, 2, 12, 0, 0)
    await utimes(file, mtime, mtime)
    return file
  }

  it('ignores an impossible body date and falls back to the file mtime', async () => {
    expect((await readVaultNote(await note('a.md', '# T\n\n**Date:** 2026-13-45\n'))).date).toBe('2026-05-02')
  })

  it('ignores an impossible calendar day like 2026-02-30', async () => {
    expect((await readVaultNote(await note('a.md', '# T\n\n**Date:** 2026-02-30\n'))).date).toBe('2026-05-02')
  })

  it('falls back to the filename date when frontmatter has an invalid one', async () => {
    expect((await readVaultNote(await note('2026-03-04 Retro.md', '---\ndate: 2026-99-99\n---\n# T\n'))).date).toBe('2026-03-04')
  })

  it('takes a later valid date in the header when an earlier one is invalid', async () => {
    expect((await readVaultNote(await note('a.md', '# T\n\nver 2026-13-45\n**Date:** 2026-04-05\n'))).date).toBe('2026-04-05')
  })
})

describe('readVaultNotes with an unreadable note', () => {
  it('skips it, reports it, and reads the rest', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'cahoots-notes-'))
    try {
      const dir = path.join(tmp, 'Proj', 'Session Notes')
      await mkdir(dir, { recursive: true })
      await writeFile(path.join(dir, '2026-01-01 Good.md'), '# Good\n')
      const bad = path.join(dir, '2026-01-02 Bad.md')
      await writeFile(bad, '# Bad\n')
      await chmod(bad, 0o000)
      const skipped: string[] = []
      const notes = await readVaultNotes(tmp, { onError: (file) => skipped.push(file) })
      expect(notes.map((n) => n.title)).toEqual(['Good'])
      expect(skipped).toEqual([bad])
      await chmod(bad, 0o600)
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  })
})
