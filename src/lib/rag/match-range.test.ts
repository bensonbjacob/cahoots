// match_chunks_hybrid's --since/--until range against the real migrations (PGlite + pgvector):
// a chunk with no occurred_at has no date to compare, so any bound leaves it out; no bound keeps it.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDb } from '@/test/pglite-db'

const MODEL = 'test:3d'
let pg: PGlite

beforeAll(async () => {
  pg = await createTestDb()
  const { rows } = await pg.query<{ id: string }>(
    `insert into public.sources (kind, project, external_id) values ('note', 'demo', 'a.md') returning id`,
  )
  const chunks: [string, string | null, string][] = [
    ['in range', '2026-03-10T12:00:00Z', '[1,0,0]'],
    ['too early', '2025-12-31T23:00:00Z', '[0.9,0.1,0]'],
    ['no date', null, '[0.95,0.05,0]'],
    ['last day', '2026-03-31T23:59:00Z', '[0.8,0.2,0]'],
  ]
  for (const [i, [label, at, vec]] of chunks.entries()) {
    await pg.query(
      `insert into public.chunks (source_id, ordinal, content, occurred_at, embedding, embedding_model)
       values ($1, $2, $3, $4, $5::extensions.vector, $6)`,
      [rows[0].id, i, `widget fix ${label}`, at, vec, MODEL],
    )
  }
}, 60_000)

afterAll(async () => {
  await pg?.close()
})

async function hybrid(since: string | null, until: string | null): Promise<string[]> {
  const { rows } = await pg.query<{ content: string }>(
    `select content from public.match_chunks_hybrid(
       query_text => 'widget fix', query_embedding => '[1,0,0]'::extensions.vector, model => $1,
       match_count => 10, since_ts => $2, until_ts => $3)`,
    [MODEL, since, until],
  )
  return rows.map((r) => r.content.replace('widget fix ', '')).sort()
}

describe('match_chunks_hybrid date range', () => {
  it('keeps the undated chunk when no bound is given', async () => {
    expect(await hybrid(null, null)).toEqual(['in range', 'last day', 'no date', 'too early'])
  })

  it('drops the undated chunk with only --since', async () => {
    expect(await hybrid('2026-01-01T00:00:00Z', null)).toEqual(['in range', 'last day'])
  })

  it('drops the undated chunk with only --until (exclusive day after)', async () => {
    expect(await hybrid(null, '2026-04-01T00:00:00Z')).toEqual(['in range', 'last day', 'too early'])
  })

  it('keeps only dated chunks inside both bounds', async () => {
    expect(await hybrid('2026-01-01T00:00:00Z', '2026-03-31T00:00:00Z')).toEqual(['in range'])
  })
})
