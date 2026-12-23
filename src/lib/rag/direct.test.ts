import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardRow } from './ask-flow'
import { CARD_SPECS } from './card'
import { CARD_PHRASES, DIRECT_LIMIT, directBackend, rankExcerpts, readExcerpts } from './direct'
import { readCards, saveCard } from './cards-file'
import type { IngestSources } from './ingest'
import type { Match } from './store'

const bug = CARD_SPECS.find((s) => s.kind === 'hardest_bug')!
let n = 0
const match = (content: string, over: Partial<Match> = {}): Match => ({
  id: `m${n++}`, source_id: `s${n}`, content, occurred_at: '2026-06-10T17:00:00Z', source_kind: 'session', external_id: 'x', project: 'Fieldnote', similarity: 0, ...over,
})

describe('rankExcerpts', () => {
  it('has phrases for every card', () => {
    for (const s of CARD_SPECS) expect(CARD_PHRASES[s.kind]?.length, s.kind).toBeGreaterThan(5)
  })
  it('puts the excerpt that tells the story first and leaves out ones with no match', () => {
    const story = match('Found the root cause: a race condition. It was still failing for hours.')
    const out = rankExcerpts([match('Renamed a button.'), match('It finally compiled.'), story], bug.query, {})
    expect(out.map((m) => m.id)[0]).toBe(story.id)
    expect(out).toHaveLength(2)
    expect(out[0].similarity).toBe(1)
  })
  it('matches whole words only', () => {
    expect(rankExcerpts([match('Semifinally, the untried retried')], bug.query, {})).toEqual([])
  })
  it('takes at most two from one source and stops at the limit', () => {
    const same = Array.from({ length: 5 }, () => match('root cause', { source_id: 'one' }))
    expect(rankExcerpts(same, bug.query, {})).toHaveLength(2)
    expect(rankExcerpts(Array.from({ length: 40 }, () => match('root cause')), bug.query, {})).toHaveLength(DIRECT_LIMIT)
  })
  it('keeps to the project, the dates and the card filter', () => {
    const inside = match('root cause')
    const all = [inside, match('root cause', { project: 'Other' }), match('root cause', { occurred_at: '2025-06-10T17:00:00Z' }), match('root cause', { occurred_at: null }), match('root cause secretproject')]
    const out = rankExcerpts(all, bug.query, { project: 'Fieldnote', since: '2026-01-01', until: '2026-12-31', where: (m) => !m.content.includes('secretproject') })
    expect(out.map((m) => m.id)).toEqual([inside.id])
  })
  it('falls back to the words of a question it has no phrases for', () => {
    expect(rankExcerpts([match('the parser rewrite'), match('nothing here')], 'parser work', {})).toHaveLength(1)
  })
})

describe('files on disk', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cahoots-direct-'))
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('reads sessions and commits, redacted, and leaves hidden projects out', async () => {
    const line = (o: object) => JSON.stringify({ sessionId: 'sess-1', cwd: '/work/Fieldnote', timestamp: '2026-06-10T17:00:00Z', version: '1', ...o })
    const file = path.join(dir, 'sess-1.jsonl')
    fs.writeFileSync(file, [
      line({ type: 'user', uuid: 'a', message: { role: 'user', content: 'Mail jane.roe@example.org about the root cause' } }),
      line({ type: 'assistant', uuid: 'b', message: { role: 'assistant', content: [{ type: 'text', text: 'Found it.' }] } }),
    ].join('\n'))
    const hiddenFile = path.join(dir, 'sess-2.jsonl')
    fs.writeFileSync(hiddenFile, line({ type: 'user', uuid: 'c', sessionId: 'sess-2', cwd: '/work/Hush', message: { role: 'user', content: 'root cause in Hush' } }))
    const sources: IngestSources = {
      home: '/home/x',
      transcriptsRoot: dir,
      transcripts: [file, hiddenFile],
      notes: [],
      edits: { projects: { '/work/Hush': { hidden: true } } } as IngestSources['edits'],
      detect: (cwd) => ({ id: cwd, git: true, exists: true }) as never,
      gitLog: async () => [{ repo: 'Fieldnote', hash: 'abcdef1234', authorDate: '2026-06-11T10:00:00Z', subject: 'fix: the real bug', body: '', filesChanged: 1, insertions: 2, deletions: 0 }] as never,
    }
    const out = await readExcerpts({}, sources)
    expect(out.map((m) => m.source_kind).sort()).toEqual(['commit', 'session'])
    const text = JSON.stringify(out)
    expect(text).toContain('[REDACTED:email]')
    expect(text).not.toContain('jane.roe')
    expect(text).not.toContain('Hush')
  })

  it('saves cards in order, private to their owner, and reads none as null', () => {
    const file = path.join(dir, 'data', 'cards.json')
    expect(readCards(file)).toBeNull()
    const row = (title: string): CardRow => ({ kind: 'hardest_bug', title, body: 'b', citations: [], query: 'q', model: 'm' })
    saveCard(row('one'), file)
    saveCard(row('two'), file)
    expect(readCards(file)?.map((c) => c.title)).toEqual(['one', 'two'])
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(fs.readdirSync(path.dirname(file))).toEqual(['cards.json'])
  })

  it('refuses to add to a damaged file rather than replacing it', () => {
    const file = path.join(dir, 'cards.json')
    fs.writeFileSync(file, '{"broken')
    expect(() => saveCard({ kind: 'k', title: 't', body: 'b', citations: [], query: 'q', model: 'm' }, file)).toThrow()
    expect(fs.readFileSync(file, 'utf8')).toBe('{"broken')
  })

  it('reads the history once for all five cards', async () => {
    const read = vi.fn(async () => [match('root cause, launched, fixed, instead of, first user')])
    const b = directBackend(read)
    await Promise.all(CARD_SPECS.map((s) => b.search(s.query, { limit: 8, mode: 'hybrid', since: '2026-01-01' })))
    expect(read).toHaveBeenCalledTimes(1)
  })
})
