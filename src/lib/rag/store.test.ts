import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { EmbeddingProvider } from '@/lib/embed'
import type { Chunk } from './chunk'
import {
  assertSourceClean,
  contentHash,
  deleteProjectSources,
  failureCategories,
  localDate,
  localNoon,
  noteExternalId,
  pruneStaleSources,
  saveSource,
  saveSources,
  SaveError,
  type SourceInput,
} from './store'

type Row = Record<string, unknown>

/** Just enough of the supabase-js query builder for store.ts, backed by arrays. */
class FakeDb {
  sources: Row[] = []
  chunks: Row[] = []
  calls: string[] = []
  rpcError: string | null = null
  private nextId = 1

  from(table: 'sources' | 'chunks') {
    return new FakeQuery(this, table)
  }

  upsertSource(input: Row): Row {
    let row = this.sources.find((s) => s.kind === input.kind && s.external_id === input.external_id)
    if (!row) {
      row = { id: `src-${this.nextId++}`, content_hash: null }
      this.sources.push(row)
    }
    Object.assign(row, input)
    return row
  }

  replace(sourceId: string, rows: Row[], hash: string | null): number {
    this.chunks = this.chunks.filter((c) => c.source_id !== sourceId).concat(rows.map((r) => ({ ...r, source_id: sourceId })))
    const src = this.sources.find((s) => s.id === sourceId)!
    src.content_hash = hash
    return rows.length
  }

  async rpc(fn: string, args: Record<string, unknown>) {
    this.calls.push(`rpc:${fn}`)
    if (this.rpcError) return { data: null, error: { message: this.rpcError } }
    if (fn === 'replace_chunks') {
      return { data: this.replace(args.p_source_id as string, args.p_rows as Row[], args.p_content_hash as string), error: null }
    }
    if (fn === 'replace_chunks_bulk') {
      let n = 0
      for (const item of args.p_rows as Row[]) n += this.replace(item.source_id as string, item.chunks as Row[], item.content_hash as string)
      return { data: n, error: null }
    }
    throw new Error(`unexpected rpc ${fn}`)
  }
}

class FakeQuery {
  private op: 'select' | 'upsert' | 'delete' = 'select'
  private payload: Row[] = []
  private filters: ((r: Row) => boolean)[] = []
  private window: [number, number] | null = null
  private isSingle = false

  constructor(
    private db: FakeDb,
    private table: 'sources' | 'chunks',
  ) {}

  upsert(rows: Row | Row[]) {
    this.op = 'upsert'
    this.payload = Array.isArray(rows) ? rows : [rows]
    this.db.calls.push(`upsert:${this.table}:${this.payload.length}`)
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  select() {
    return this
  }
  eq(col: string, v: unknown) {
    this.filters.push((r) => r[col] === v)
    return this
  }
  in(col: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[col]))
    return this
  }
  order() {
    return this
  }
  range(from: number, to: number) {
    this.window = [from, to]
    return this
  }
  single() {
    this.isSingle = true
    return this
  }

  private run(): { data: unknown; error: null } {
    const rows = this.table === 'sources' ? this.db.sources : this.db.chunks
    if (this.op === 'upsert') {
      const out = this.payload.map((p) => ({ ...this.db.upsertSource(p) }))
      return { data: this.isSingle ? out[0] : out, error: null }
    }
    const hit = rows.filter((r) => this.filters.every((f) => f(r)))
    if (this.op === 'delete') {
      this.db.calls.push(`delete:${this.table}:${hit.length}`)
      if (this.table === 'sources') this.db.sources = rows.filter((r) => !hit.includes(r))
      return { data: null, error: null }
    }
    const page = this.window ? hit.slice(this.window[0], this.window[1] + 1) : hit
    return { data: page.map((r) => ({ ...r })), error: null }
  }

  then<T>(resolve: (v: { data: unknown; error: null }) => T, reject?: (e: unknown) => T) {
    try {
      return Promise.resolve(resolve(this.run()))
    } catch (e) {
      return reject ? Promise.resolve(reject(e)) : Promise.reject(e)
    }
  }
}

function fakeEmbedder(dims = 3): EmbeddingProvider & { embedDocuments: ReturnType<typeof vi.fn> } {
  return {
    id: 'test:model',
    dims,
    embedDocuments: vi.fn(async (texts: string[]) => texts.map(() => Array.from({ length: dims }, () => 0.5))),
    embedQuery: vi.fn(async () => Array.from({ length: dims }, () => 0.5)),
  }
}

const chunk = (content: string, ordinal = 0, occurredAt = '2026-10-01T12:00:00-04:00'): Chunk => ({
  ordinal,
  content,
  occurredAt,
  redactionCounts: {},
})

const session: SourceInput = { kind: 'session', project: 'Lanternfish', externalId: 'sess-1', title: 'A session' }
const asDb = (db: FakeDb) => db as unknown as SupabaseClient

describe('contentHash', () => {
  it('is stable and changes with content, timestamps and model', () => {
    const base = contentHash([chunk('a'), chunk('b', 1)], 'm1')
    expect(base).toMatch(/^[0-9a-f]{64}$/)
    expect(contentHash([chunk('a'), chunk('b', 1)], 'm1')).toBe(base)
    expect(contentHash([chunk('a'), chunk('c', 1)], 'm1')).not.toBe(base)
    expect(contentHash([chunk('a'), chunk('b', 1)], 'm2')).not.toBe(base)
    expect(contentHash([chunk('a', 0, '2026-10-01'), chunk('b', 1)], 'm1')).not.toBe(base)
    // Join boundaries matter: ["ab"] is not ["a", "b"].
    expect(contentHash([chunk('ab')], 'm1')).not.toBe(contentHash([chunk('a'), chunk('b', 1)], 'm1'))
  })
})

describe('saveSource', () => {
  it('embeds, then replaces chunks and the content hash in one rpc', async () => {
    const db = new FakeDb()
    const embedder = fakeEmbedder()
    const chunks = [chunk('one'), chunk('two', 1)]
    const res = await saveSource(asDb(db), embedder, session, chunks)
    expect(res).toEqual({ sourceId: 'src-1', chunks: 2, skipped: false })
    expect(db.calls).toEqual(['upsert:sources:1', 'rpc:replace_chunks'])
    expect(db.chunks).toHaveLength(2)
    expect(db.chunks[0]).toMatchObject({ ordinal: 0, content: 'one', embedding: '[0.5,0.5,0.5]', embedding_model: 'test:model' })
    expect(db.sources[0].content_hash).toBe(contentHash(chunks, 'test:model'))
  })

  it('skips embedding and writing chunks when the content hash is unchanged', async () => {
    const db = new FakeDb()
    const embedder = fakeEmbedder()
    await saveSource(asDb(db), embedder, session, [chunk('one')])
    db.calls = []
    const res = await saveSource(asDb(db), embedder, { ...session, title: 'Renamed' }, [chunk('one')])
    expect(res).toEqual({ sourceId: 'src-1', chunks: 0, skipped: true })
    expect(embedder.embedDocuments).toHaveBeenCalledTimes(1)
    expect(db.calls).toEqual(['upsert:sources:1'])
    expect(db.sources[0].title).toBe('Renamed')
  })

  it('keeps the old chunks when embedding fails', async () => {
    const db = new FakeDb()
    await saveSource(asDb(db), fakeEmbedder(), session, [chunk('old')])
    const broken = fakeEmbedder()
    broken.embedDocuments.mockRejectedValueOnce(new Error('model crashed'))
    const err = await saveSource(asDb(db), broken, session, [chunk('new')]).catch((e) => e)
    expect(err).toBeInstanceOf(SaveError)
    expect(err.stage).toBe('embed')
    expect(db.chunks.map((c) => c.content)).toEqual(['old'])
  })

  it('rejects a vector count or dimension mismatch before writing', async () => {
    const db = new FakeDb()
    const short = fakeEmbedder()
    short.embedDocuments.mockResolvedValueOnce([[0.1, 0.2, 0.3]])
    await expect(saveSource(asDb(db), short, session, [chunk('a'), chunk('b', 1)])).rejects.toThrow(/2 chunks.*1 vectors/)
    const wrongDims = fakeEmbedder()
    wrongDims.embedDocuments.mockResolvedValueOnce([[0.1, 0.2]])
    await expect(saveSource(asDb(db), wrongDims, session, [chunk('a')])).rejects.toThrow(/dims/)
    expect(db.calls.filter((c) => c.startsWith('rpc'))).toEqual([])
  })

  it('surfaces a replace_chunks error as a db failure', async () => {
    const db = new FakeDb()
    db.rpcError = 'boom'
    const err = await saveSource(asDb(db), fakeEmbedder(), session, [chunk('a')]).catch((e) => e)
    expect(err).toBeInstanceOf(SaveError)
    expect(err.stage).toBe('db')
  })

  it('assertClean-checks externalId and metadata before touching the db or embedder', async () => {
    const db = new FakeDb()
    const embedder = fakeEmbedder()
    await expect(
      saveSource(asDb(db), embedder, { ...session, externalId: 'notes from jane.doe@example.com' }, [chunk('a')]),
    ).rejects.toThrow(/assertClean.*email/)
    await expect(
      saveSource(asDb(db), embedder, { ...session, metadata: { file: 'call 555-867-5309.md' } }, [chunk('a')]),
    ).rejects.toThrow(/assertClean.*phone/)
    expect(db.calls).toEqual([])
    expect(embedder.embedDocuments).not.toHaveBeenCalled()
  })
})

describe('saveSources (bulk)', () => {
  const commits = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      source: { kind: 'commit' as const, project: 'Lanternfish', externalId: `Lanternfish:${i}` },
      chunks: [chunk(`commit ${i}`)],
    }))

  it('upserts sources once, embeds in batches and replaces chunks per batch', async () => {
    const db = new FakeDb()
    const embedder = fakeEmbedder()
    const res = await saveSources(asDb(db), embedder, commits(300), { batchSize: 256 })
    expect(res).toMatchObject({ saved: 300, skipped: 0, chunks: 300, failed: 0, failures: {} })
    expect(embedder.embedDocuments.mock.calls.map((c) => c[0].length)).toEqual([256, 44])
    expect(db.calls).toEqual(['upsert:sources:300', 'rpc:replace_chunks_bulk', 'rpc:replace_chunks_bulk'])
    expect(db.chunks).toHaveLength(300)
    expect(res.seen).toHaveLength(300)
  })

  it('skips unchanged sources on a re-run', async () => {
    const db = new FakeDb()
    const embedder = fakeEmbedder()
    await saveSources(asDb(db), embedder, commits(5))
    const items = commits(5)
    items[2].chunks = [chunk('amended')]
    const res = await saveSources(asDb(db), embedder, items)
    expect(res).toMatchObject({ saved: 1, skipped: 4, chunks: 1 })
    expect(embedder.embedDocuments).toHaveBeenLastCalledWith(['amended'])
  })

  it('counts an unclean source by category, leaves it unseen and saves the rest', async () => {
    const db = new FakeDb()
    const items = commits(3)
    items[1].chunks = [chunk('ping jane.doe@example.com')]
    const res = await saveSources(asDb(db), fakeEmbedder(), items)
    expect(res).toMatchObject({ saved: 2, failed: 1, failures: { 'unredacted:email': 1 } })
    expect(res.seen).toEqual(['Lanternfish:0', 'Lanternfish:2'])
  })

  it('counts a failed batch as embed failures and continues with the next batch', async () => {
    const db = new FakeDb()
    const embedder = fakeEmbedder()
    embedder.embedDocuments.mockRejectedValueOnce(new Error('oom'))
    const res = await saveSources(asDb(db), embedder, commits(5), { batchSize: 2 })
    expect(res).toMatchObject({ saved: 3, failed: 2, failures: { embed: 2 } })
    // Seen: a transient failure must not make prune delete the stored copy.
    expect(res.seen).toHaveLength(5)
  })
})

describe('failureCategories', () => {
  it('reports only category names for assertClean errors', () => {
    expect(failureCategories(new Error('assertClean: unredacted content found (email, phone)'))).toEqual([
      'unredacted:email',
      'unredacted:phone',
    ])
  })
  it('uses the stage of a SaveError and "other" for anything else', () => {
    expect(failureCategories(new SaveError('db', 'x'))).toEqual(['db'])
    expect(failureCategories(new Error('nope'))).toEqual(['other'])
  })
})

describe('pruneStaleSources', () => {
  it("deletes only the project's sources of the given kinds that were not seen, across pages", async () => {
    const db = new FakeDb()
    for (let i = 0; i < 5; i++) db.upsertSource({ kind: 'commit', project: 'Lanternfish', external_id: `Lanternfish:${i}` })
    db.upsertSource({ kind: 'note', project: 'Lanternfish', external_id: 'n1' })
    db.upsertSource({ kind: 'commit', project: 'Other', external_id: 'Other:1' })
    const n = await pruneStaleSources(asDb(db), 'Lanternfish', ['commit'], new Set(['Lanternfish:1', 'Lanternfish:3']), { pageSize: 2 })
    expect(n).toBe(3)
    expect(db.sources.map((s) => s.external_id).sort()).toEqual(['Lanternfish:1', 'Lanternfish:3', 'Other:1', 'n1'])
  })
})

describe('local note dates', () => {
  const NY = 'America/New_York'

  it('stores a note date as local noon with the zone offset for that date', () => {
    expect(localNoon('2026-07-01', NY)).toBe('2026-07-01T12:00:00-04:00')
    expect(localNoon('2026-01-15', NY)).toBe('2026-01-15T12:00:00-05:00')
    // DST starts 2026-03-08 and ends 2026-11-01 at 02:00 local, so noon is already on the new offset.
    expect(localNoon('2026-03-08', NY)).toBe('2026-03-08T12:00:00-04:00')
    expect(localNoon('2026-11-01', NY)).toBe('2026-11-01T12:00:00-05:00')
    expect(localNoon('2026-07-01', 'Pacific/Kiritimati')).toBe('2026-07-01T12:00:00+14:00')
    expect(localNoon('2026-07-01', 'UTC')).toBe('2026-07-01T12:00:00+00:00')
  })

  it('round-trips through localDate, which reads timestamps in the same zone', () => {
    for (const d of ['2026-01-01', '2026-03-08', '2026-07-04', '2026-11-01', '2026-12-31']) {
      expect(localDate(localNoon(d, NY), NY)).toBe(d)
      expect(localDate(localNoon(d))).toBe(d)
    }
    expect(localDate('2026-10-02T02:30:00Z', NY)).toBe('2026-10-01')
    expect(localDate(null)).toBe('')
  })
})

describe('noteExternalId', () => {
  it('uses the vault-relative path when the filename is clean', () => {
    expect(noteExternalId('Maple Harbor', '2026-10-01 launch.md')).toBe('Maple Harbor/Session Notes/2026-10-01 launch.md')
  })
  it('falls back to a filename hash when the filename would leak', () => {
    const file = 'call with jane.doe@example.com.md'
    const sha = createHash('sha1').update(file).digest('hex').slice(0, 12)
    expect(noteExternalId('Lanternfish', file)).toBe(`Lanternfish/note-${sha}`)
  })
})

describe('assertSourceClean', () => {
  it('checks the project name too', () => {
    expect(() => assertSourceClean({ ...session, project: 'leak-dev@example.com' }, [chunk('ok')])).toThrow(/unredacted content found \(email\)/)
    expect(() => assertSourceClean(session, [chunk('ok')])).not.toThrow()
  })
})

describe('deleteProjectSources', () => {
  it('deletes every source of one project and no other, returning the count', async () => {
    const db = new FakeDb()
    const embedder = fakeEmbedder()
    await saveSource(asDb(db), embedder, session, [chunk('one')])
    await saveSource(asDb(db), embedder, { ...session, kind: 'note', externalId: 'n1' }, [chunk('two')])
    await saveSource(asDb(db), embedder, { ...session, project: 'Other', externalId: 'sess-2' }, [chunk('three')])
    expect(await deleteProjectSources(asDb(db), 'Lanternfish')).toBe(2)
    expect(db.sources.map((s) => s.project)).toEqual(['Other'])
  })

  it('returns 0 and deletes nothing for a project with no rows', async () => {
    const db = new FakeDb()
    expect(await deleteProjectSources(asDb(db), 'Nope')).toBe(0)
    expect(db.calls.some((c) => c.startsWith('delete:'))).toBe(false)
  })
})
