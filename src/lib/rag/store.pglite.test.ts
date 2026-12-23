import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { EmbeddingProvider } from '@/lib/embed'
import { createTestDb, resetTestDb, supabaseOverPglite } from '@/test/pglite-db'
import type { Chunk } from './chunk'
import { loadSourceStates, saveSource, type SourceInput } from './store'

// Two store performance checks, against the real schema.
const MODEL = 'local:Xenova/bge-small-en-v1.5'

function embedder(id = MODEL): EmbeddingProvider & { calls: string[][] } {
  const vec = (text: string) => {
    const v = Array.from({ length: 384 }, (_, i) => createHash('sha256').update(`${id}:${i}:${text}`).digest().readInt16BE(0))
    const norm = Math.hypot(...v)
    return v.map((x) => x / norm)
  }
  const calls: string[][] = []
  return {
    id,
    dims: 384,
    calls,
    async embedDocuments(texts) {
      calls.push(texts)
      return texts.map(vec)
    },
    async embedQuery(text) {
      return vec(text)
    },
  }
}

const chunk = (ordinal: number, content: string): Chunk => ({ ordinal, content, occurredAt: '2026-09-05T10:00:00.000Z', redactionCounts: {} })
const chunks = (...texts: string[]) => texts.map((t, i) => chunk(i, t))

const session = (over: Partial<SourceInput> = {}): SourceInput => ({
  kind: 'session',
  project: 'Widget',
  externalId: 'sess-1',
  title: 'Build the thing',
  startedAt: '2026-09-05T10:00:00.000Z',
  endedAt: '2026-09-05T11:00:00.000Z',
  metadata: { file: 'sess-1.jsonl', messages: 4 },
  ...over,
})

let pg: PGlite
beforeAll(async () => {
  pg = await createTestDb()
}, 60_000)
afterAll(async () => {
  await pg?.close()
})
beforeEach(async () => {
  await resetTestDb(pg)
})

const db = () => supabaseOverPglite(pg)

async function vectors() {
  const { rows } = await pg.query<{ content: string; v: string; model: string }>(
    `select content, embedding::text as v, embedding_model as model from public.chunks order by ordinal`,
  )
  return rows
}

async function sourceVersion(externalId = 'sess-1') {
  const { rows } = await pg.query<{ x: string; title: string | null }>(
    `select xmin::text as x, title from public.sources where external_id = $1`,
    [externalId],
  )
  return rows[0]
}

describe('saveSource reuses stored vectors for unchanged chunks (finding 2)', () => {
  it('embeds only the chunks whose text is new, and keeps the old vectors exactly', async () => {
    const e = embedder()
    await saveSource(db(), e, session(), chunks('alpha', 'beta', 'gamma'))
    const before = await vectors()

    const res = await saveSource(db(), e, session(), chunks('alpha', 'beta', 'gamma', 'delta'))
    expect(res).toMatchObject({ chunks: 4, skipped: false })
    expect(e.calls).toEqual([['alpha', 'beta', 'gamma'], ['delta']])

    const after = await vectors()
    expect(after.map((r) => r.content)).toEqual(['alpha', 'beta', 'gamma', 'delta'])
    expect(after.slice(0, 3).map((r) => r.v)).toEqual(before.map((r) => r.v))
    // And they equal what a fresh embed would store.
    await resetTestDb(pg)
    await saveSource(db(), embedder(), session(), chunks('alpha', 'beta', 'gamma', 'delta'))
    expect((await vectors()).map((r) => r.v)).toEqual(after.map((r) => r.v))
  })

  it('reuses a vector when a chunk moves to another ordinal', async () => {
    const e = embedder()
    await saveSource(db(), e, session(), chunks('alpha', 'beta'))
    await saveSource(db(), e, session(), chunks('zero', 'alpha', 'beta'))
    expect(e.calls.at(-1)).toEqual(['zero'])
  })

  it('re-embeds everything when the model changed', async () => {
    await saveSource(db(), embedder('local:old-model'), session(), chunks('alpha', 'beta'))
    const e = embedder()
    await saveSource(db(), e, session(), chunks('alpha', 'beta'))
    expect(e.calls).toEqual([['alpha', 'beta']])
    expect(new Set((await vectors()).map((r) => r.model))).toEqual(new Set([MODEL]))
  })

  it('calls the embedder not at all when every chunk is known but the hash differs', async () => {
    const e = embedder()
    await saveSource(db(), e, session(), chunks('alpha', 'beta'))
    // A date fix changes the hash, not the text.
    const moved = chunks('alpha', 'beta').map((c) => ({ ...c, occurredAt: '2026-09-05T12:00:00.000Z' }))
    const res = await saveSource(db(), e, session(), moved)
    expect(res.skipped).toBe(false)
    expect(e.calls).toHaveLength(1)
  })
})

describe('saveSource skips the sources write for an unchanged session (finding 3)', () => {
  it('writes nothing when the hash and the source row match what is stored', async () => {
    const e = embedder()
    await saveSource(db(), e, session(), chunks('alpha'))
    const before = await sourceVersion()
    const known = await loadSourceStates(db(), 'Widget', ['session', 'note'])

    const res = await saveSource(db(), e, session(), chunks('alpha'), known.get('sess-1'))
    expect(res).toMatchObject({ skipped: true, chunks: 0 })
    expect(res.sourceId).toBe(known.get('sess-1')!.id)
    expect(await sourceVersion()).toEqual(before)
    expect(e.calls).toHaveLength(1)
  })

  it('still updates the row when only its title, times or metadata changed', async () => {
    const e = embedder()
    await saveSource(db(), e, session(), chunks('alpha'))
    const changes: Partial<SourceInput>[] = [
      { title: 'Renamed' },
      { endedAt: '2026-09-05T12:00:00.000Z' },
      { metadata: { file: 'sess-1.jsonl', messages: 5 } },
    ]
    let now: Partial<SourceInput> = {}
    for (const over of changes) {
      now = { ...now, ...over }
      const known = await loadSourceStates(db(), 'Widget', ['session'])
      const before = await sourceVersion()
      const res = await saveSource(db(), e, session(now), chunks('alpha'), known.get('sess-1'))
      expect(res.skipped, JSON.stringify(over)).toBe(true)
      expect((await sourceVersion()).x, JSON.stringify(over)).not.toBe(before.x)
    }
    expect((await sourceVersion()).title).toBe('Renamed')
    expect(e.calls).toHaveLength(1)
  })

  it('treats the same instant in another format, and metadata keys in another order, as unchanged', async () => {
    const e = embedder()
    await saveSource(db(), e, session(), chunks('alpha'))
    const before = await sourceVersion()
    const known = await loadSourceStates(db(), 'Widget', ['session'])
    const same = session({ startedAt: '2026-09-05T10:00:00Z', metadata: { messages: 4, file: 'sess-1.jsonl' } })
    expect((await saveSource(db(), e, same, chunks('alpha'), known.get('sess-1'))).skipped).toBe(true)
    expect(await sourceVersion()).toEqual(before)
  })

  it('loads every source of the project and kinds asked for, across pages', async () => {
    const e = embedder()
    for (const id of ['a', 'b', 'c']) await saveSource(db(), e, session({ externalId: id }), chunks(id))
    await saveSource(db(), e, session({ externalId: 'other', project: 'Gadget' }), chunks('x'))
    const known = await loadSourceStates(db(), 'Widget', ['session'], { pageSize: 2 })
    expect([...known.keys()].sort()).toEqual(['a', 'b', 'c'])
  })

  it('still refuses unredacted content before the skip', async () => {
    const e = embedder()
    await saveSource(db(), e, session(), chunks('alpha'))
    const known = await loadSourceStates(db(), 'Widget', ['session'])
    const leak = session({ title: 'mail jane.doe@example.com' })
    await expect(saveSource(db(), e, leak, chunks('alpha'), known.get('sess-1'))).rejects.toThrow(/assertClean/)
  })
})

describe('chunks indexes (finding 6)', () => {
  it('drops the redundant source_id index and keeps the unique (source_id, ordinal) one that covers it', async () => {
    const { rows } = await pg.query<{ indexname: string; indexdef: string }>(
      `select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = 'chunks'`,
    )
    expect(rows.map((r) => r.indexname)).not.toContain('chunks_source_idx')
    expect(rows.some((r) => /UNIQUE INDEX .* \(source_id, ordinal\)/.test(r.indexdef))).toBe(true)
  })
})
