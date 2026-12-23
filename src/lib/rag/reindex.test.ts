import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createTestDb, resetTestDb, supabaseOverPglite } from '@/test/pglite-db'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { EmbeddingProvider } from '@/lib/embed'
import { setPrivateTerms } from '@/lib/redact'
import { reindex } from './reindex'
import { SaveError } from './store'

type Row = Record<string, unknown>

/** The slice of the supabase-js builder reindex uses, backed by arrays. */
class FakeDb {
  sources: Row[] = []
  chunks: Row[] = []
  from(table: 'sources' | 'chunks') {
    return new Q(this, table)
  }
  async rpc(fn: string, args: { p_rows: { id: string; [k: string]: unknown }[] }) {
    const table = fn === 'update_chunks_bulk' ? this.chunks : this.sources
    for (const { id, ...patch } of args.p_rows) Object.assign(table.find((r) => r.id === id) ?? {}, patch)
    return { data: args.p_rows.length, error: null }
  }
}

class Q {
  private op: 'select' | 'update' | 'delete' = 'select'
  private patch: Row = {}
  private filters: ((r: Row) => boolean)[] = []
  private max = Infinity
  constructor(
    private db: FakeDb,
    private table: 'sources' | 'chunks',
  ) {}
  select() {
    return this
  }
  update(patch: Row) {
    this.op = 'update'
    this.patch = patch
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  eq(c: string, v: unknown) {
    this.filters.push((r) => r[c] === v)
    return this
  }
  in(c: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[c]))
    return this
  }
  gt(c: string, v: unknown) {
    this.filters.push((r) => (r[c] as string) > (v as string))
    return this
  }
  order() {
    return this
  }
  limit(n: number) {
    this.max = n
    return this
  }
  then<T>(resolve: (v: { data: unknown; error: null }) => T) {
    const rows = this.table === 'sources' ? this.db.sources : this.db.chunks
    const hit = rows.filter((r) => this.filters.every((f) => f(r))).sort((a, b) => String(a.id).localeCompare(String(b.id)))
    if (this.op === 'update') hit.forEach((r) => Object.assign(r, this.patch))
    if (this.op === 'delete') {
      if (this.table === 'sources') {
        this.db.sources = rows.filter((r) => !hit.includes(r))
        this.db.chunks = this.db.chunks.filter((c) => !hit.some((s) => s.id === c.source_id))
      } else this.db.chunks = rows.filter((r) => !hit.includes(r))
    }
    return Promise.resolve(resolve({ data: this.op === 'select' ? hit.slice(0, this.max).map((r) => ({ ...r })) : null, error: null }))
  }
}

function embedder(): EmbeddingProvider & { embedDocuments: ReturnType<typeof vi.fn> } {
  return {
    id: 'test:model',
    dims: 3,
    embedDocuments: vi.fn(async (texts: string[]) => texts.map(() => [1, 2, 3])),
    embedQuery: vi.fn(async () => [1, 2, 3]),
  }
}

const asDb = (db: FakeDb) => db as unknown as SupabaseClient

function seed() {
  const db = new FakeDb()
  db.sources = [
    { id: 's1', kind: 'session', project: 'P', external_id: 'sess-1', title: 'Ship Zorblax today', metadata: {}, content_hash: 'h1' },
    { id: 's2', kind: 'session', project: 'P', external_id: 'sess-2', title: 'Fine title', metadata: {}, content_hash: 'h2' },
    { id: 's3', kind: 'note', project: 'P', external_id: 'P/Session Notes/Zorblax.md', title: 'Notes', metadata: {}, content_hash: 'h3' },
  ]
  db.chunks = [
    { id: 'c1', source_id: 's1', content: 'We talked about Zorblax at length', embedding: '[0,0,0]', embedding_model: 'old' },
    { id: 'c2', source_id: 's1', content: 'Nothing private here', embedding: '[0,0,0]', embedding_model: 'old' },
    { id: 'c3', source_id: 's2', content: 'Also clean', embedding: '[0,0,0]', embedding_model: 'old' },
    { id: 'c4', source_id: 's3', content: 'clean chunk of a doomed source', embedding: '[0,0,0]', embedding_model: 'old' },
  ]
  return db
}

afterEach(() => setPrivateTerms(null))

describe('reindex', () => {
  it('does nothing and embeds nothing when everything is already clean', async () => {
    const db = seed()
    const e = embedder()
    expect(await reindex(asDb(db), e, { apply: true })).toEqual({ applied: true, sources: 3, sourcesRetitled: 0, sourcesDeleted: 0, chunks: 4, chunksRewritten: 0, chunksDeleted: 0 })
    expect(e.embedDocuments).not.toHaveBeenCalled()
  })

  it('redacts a newly added private term in titles and chunks, re-embeds changed chunks, and clears their source hash', async () => {
    const db = seed()
    const e = embedder()
    setPrivateTerms(['Zorblax'])
    const res = await reindex(asDb(db), e, { pageSize: 2, apply: true })
    // s3's external id carries the term, so that source (and its chunk) is dropped.
    expect(res).toEqual({ applied: true, sources: 3, sourcesRetitled: 1, sourcesDeleted: 1, chunks: 3, chunksRewritten: 1, chunksDeleted: 0 })
    expect(db.sources.map((s) => s.id)).toEqual(['s1', 's2'])
    expect(db.sources[0].title).toBe('Ship [REDACTED:private] today')
    expect(db.chunks.find((c) => c.id === 'c1')).toMatchObject({
      content: 'We talked about [REDACTED:private] at length',
      embedding: '[1,2,3]',
      embedding_model: 'test:model',
    })
    expect(e.embedDocuments).toHaveBeenCalledWith(['We talked about [REDACTED:private] at length'])
    expect(db.chunks.find((c) => c.id === 'c2')?.embedding_model).toBe('old')
    expect(db.sources.find((s) => s.id === 's1')?.content_hash).toBeNull()
    expect(db.sources.find((s) => s.id === 's2')?.content_hash).toBe('h2')
    expect(db.chunks.some((c) => c.source_id === 's3')).toBe(false)
  })

  it('deletes a source whose project or metadata fails the check', async () => {
    const db = seed()
    db.sources[1].project = 'leak-dev@example.com'
    db.sources[0].metadata = { file: 'a@b.com' }
    const res = await reindex(asDb(db), embedder(), { apply: true })
    expect(res.sourcesDeleted).toBe(2)
    expect(db.sources.map((s) => s.id)).toEqual(['s3'])
  })

  it('is a dry run by default: same counts, nothing written, nothing embedded', async () => {
    const db = seed()
    const before = JSON.stringify(db)
    const e = embedder()
    setPrivateTerms(['Zorblax'])
    const res = await reindex(asDb(db), e)
    expect(res).toEqual({ applied: false, sources: 3, sourcesRetitled: 1, sourcesDeleted: 1, chunks: 4, chunksRewritten: 1, chunksDeleted: 0 })
    expect(JSON.stringify(db)).toBe(before)
    expect(e.embedDocuments).not.toHaveBeenCalled()
  })

  it('throws a SaveError and deletes nothing when embedding changed chunks fails', async () => {
    const db = seed()
    const e = embedder()
    e.embedDocuments.mockRejectedValue(new Error('model crashed'))
    setPrivateTerms(['Zorblax'])
    const err = await reindex(asDb(db), e, { apply: true }).catch((x) => x)
    expect(err).toBeInstanceOf(SaveError)
    expect(err.stage).toBe('embed')
    expect(db.chunks.map((c) => c.id)).toContain('c1')
    expect(db.chunks.find((c) => c.id === 'c1')?.content).toBe('We talked about Zorblax at length')
  })

  it('throws a SaveError when a vector has the wrong size, keeping the chunk', async () => {
    const db = seed()
    const e = embedder()
    e.embedDocuments.mockResolvedValue([[1, 2]])
    setPrivateTerms(['Zorblax'])
    await expect(reindex(asDb(db), e, { apply: true })).rejects.toBeInstanceOf(SaveError)
    expect(db.chunks.find((c) => c.id === 'c1')).toBeDefined()
  })

  it('pages through every row even when rows are deleted mid-run', async () => {
    const db = new FakeDb()
    for (let i = 0; i < 7; i++) db.sources.push({ id: `s${i}`, kind: 'session', project: 'P', external_id: i % 2 ? `x${i}@example.com` : `ok-${i}`, title: null, metadata: {} })
    const res = await reindex(asDb(db), embedder(), { pageSize: 2, apply: true })
    expect(res.sources).toBe(7)
    expect(res.sourcesDeleted).toBe(3)
    expect(db.sources).toHaveLength(4)
  })
})

describe('reindex against Postgres', () => {
  let pg: PGlite
  beforeAll(async () => {
    pg = await createTestDb()
  })
  afterAll(async () => {
    await pg.close()
  })
  beforeEach(async () => {
    await resetTestDb(pg)
  })

  const MODEL = 'local:Xenova/bge-small-en-v1.5'
  const vec = (x: number) => Array.from({ length: 384 }, (_, i) => (i === 0 ? x : 0.001))
  const vecText = (x: number) => JSON.stringify(vec(x))
  const bigEmbedder = (): EmbeddingProvider => ({
    id: MODEL,
    dims: 384,
    embedDocuments: async (texts) => texts.map(() => vec(1)),
    embedQuery: async () => vec(1),
  })

  async function seedPg() {
    const src = await pg.query<{ id: string }>(
      `insert into public.sources (kind, project, external_id, title, metadata, content_hash)
       values ('session', 'P', 'sess-1', 'Ship Zorblax today', '{}', 'h1') returning id`,
    )
    const sid = src.rows[0].id
    for (let i = 0; i < 5; i++) {
      await pg.query(`insert into public.chunks (source_id, ordinal, content, embedding, embedding_model) values ($1, $2, $3, $4, 'old')`, [
        sid,
        i,
        i < 3 ? `Zorblax talk ${i}` : `clean ${i}`,
        vecText(0.5),
      ])
    }
    return sid
  }

  // pglite-db's shim has no limit/gt/update, which reindex's paging and hash clearing need, so reads and
  // those writes go through this small builder; rpc goes to the shim and is counted.
  function counting() {
    const real = supabaseOverPglite(pg)
    const rpcs: string[] = []
    const from = (table: string) => {
      let op: 'select' | 'update' | 'delete' = 'select'
      let cols = '*'
      const where: string[] = []
      const params: unknown[] = []
      let order = ''
      let max = ''
      const b = {
        select(c: string) { cols = c; return b },
        update(patch: Record<string, unknown>) {
          op = 'update'
          cols = Object.keys(patch).map((k) => `${k} = $${params.push(patch[k])}`).join(', ')
          return b
        },
        delete() { op = 'delete'; return b },
        in(c: string, v: unknown[]) { where.push(`${c} = any($${params.push(v)})`); return b },
        gt(c: string, v: unknown) { where.push(`${c} > $${params.push(v)}`); return b },
        order(c: string) { order = ` order by ${c}`; return b },
        limit(n: number) { max = ` limit ${n}`; return b },
        then(ok: (r: { data: unknown; error: { message: string } | null }) => unknown) {
          const w = where.length ? ` where ${where.join(' and ')}` : ''
          const sql =
            op === 'select' ? `select ${cols} from public.${table}${w}${order}${max}`
            : op === 'update' ? `update public.${table} set ${cols}${w}`
            : `delete from public.${table}${w}`
          return pg.query(sql, params).then(
            (r) => ok({ data: op === 'select' ? r.rows : null, error: null }),
            (e: Error) => ok({ data: null, error: { message: e.message } }),
          )
        },
      }
      return b
    }
    const db = { from, rpc: (fn: string, a: Record<string, unknown>) => (rpcs.push(fn), real.rpc(fn, a)) }
    return { db: db as unknown as SupabaseClient, rpcs }
  }

  it('writes a page of changed chunks and titles in one rpc each, leaving unchanged chunks alone', async () => {
    await seedPg()
    setPrivateTerms(['Zorblax'])
    const { db, rpcs } = counting()
    const res = await reindex(db, bigEmbedder(), { apply: true })
    expect(res).toMatchObject({ chunks: 5, chunksRewritten: 3, sourcesRetitled: 1 })
    expect(rpcs.filter((f) => f === 'update_chunks_bulk')).toHaveLength(1)
    expect(rpcs.filter((f) => f === 'update_source_titles_bulk')).toHaveLength(1)
    const rows = (await pg.query<{ ordinal: number; content: string; embedding: string; embedding_model: string }>(
      `select ordinal, content, embedding::text as embedding, embedding_model from public.chunks order by ordinal`,
    )).rows
    for (const r of rows.slice(0, 3)) {
      expect(r.content).toContain('[REDACTED:private]')
      expect(r.embedding_model).toBe(MODEL)
      expect(JSON.parse(r.embedding)[0]).toBeCloseTo(1)
    }
    for (const r of rows.slice(3)) {
      expect(r.embedding_model).toBe('old')
      expect(JSON.parse(r.embedding)[0]).toBeCloseTo(0.5)
    }
    const s = (await pg.query<{ title: string; content_hash: string | null }>(`select title, content_hash from public.sources`)).rows[0]
    expect(s.title).toBe('Ship [REDACTED:private] today')
    expect(s.content_hash).toBeNull()
  })

  it('writes nothing and calls no rpc on a dry run', async () => {
    await seedPg()
    setPrivateTerms(['Zorblax'])
    const { db, rpcs } = counting()
    await reindex(db, bigEmbedder())
    expect(rpcs).toEqual([])
    const r = await pg.query(`select 1 from public.chunks where embedding_model = 'old' and content like '%Zorblax%'`)
    expect(r.rows).toHaveLength(3)
  })

  it('update_chunks_bulk rejects an unknown id and rolls the whole call back', async () => {
    await seedPg()
    const real = supabaseOverPglite(pg)
    const id = (await pg.query<{ id: string }>(`select id from public.chunks limit 1`)).rows[0].id
    const row = (i: string) => ({ id: i, content: 'new', embedding: vecText(1), embedding_model: MODEL })
    const out = await real.rpc('update_chunks_bulk', { p_rows: [row(id), row('00000000-0000-0000-0000-000000000000')] })
    expect(out.error).toBeTruthy()
    expect((await pg.query(`select 1 from public.chunks where content = 'new'`)).rows).toHaveLength(0)
    expect((await pg.query(`select count(*)::int as n from public.chunks`)).rows[0]).toEqual({ n: 5 })
  })
})
