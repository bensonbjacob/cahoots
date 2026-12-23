import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { rangeParams, searchChunks, type Match } from './store'
import type { EmbeddingProvider } from '@/lib/embed'
import type { PairScorer } from './rerank'

const m = (id: string, source: string, content: string): Match => ({
  id,
  source_id: source,
  content,
  occurred_at: null,
  source_kind: 'session',
  external_id: source,
  project: 'Lighthouse',
  similarity: 0.5,
})

function fakeDb(rows: Match[]) {
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const db = {
    async rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args })
      return { data: rows, error: null }
    },
  } as unknown as SupabaseClient
  return { db, calls }
}

const embedder: EmbeddingProvider = {
  id: 'test',
  dims: 2,
  embedDocuments: async (t) => t.map(() => [0, 0]),
  embedQuery: async () => [0, 0],
}

const byKeyword: PairScorer = async (q, docs) => docs.map((d) => (d.includes('target') ? 10 : 0))

describe('rangeParams / date range', () => {
  it('maps since to local midnight and until to the next local midnight (exclusive)', () => {
    expect(rangeParams('2026-10-24', '2026-10-31', 'UTC')).toEqual({ since_ts: '2026-10-24T00:00:00.000Z', until_ts: '2026-11-01T00:00:00.000Z' })
    expect(rangeParams('2026-10-24', undefined, 'UTC')).toEqual({ since_ts: '2026-10-24T00:00:00.000Z' })
    expect(rangeParams()).toEqual({})
  })

  it('reads the dates as local midnights, so a 02:00Z session is still the previous New York day', () => {
    expect(rangeParams('2026-03-01', '2026-03-07', 'America/New_York')).toEqual({ since_ts: '2026-03-01T05:00:00.000Z', until_ts: '2026-03-08T05:00:00.000Z' })
  })

  it('sends the bounds to both RPCs, and nothing extra without a range', async () => {
    for (const mode of ['vector', 'hybrid'] as const) {
      const ranged = fakeDb([])
      await searchChunks(ranged.db, embedder, 'q', { mode, since: '2026-10-24', until: '2026-10-31' })
      expect(ranged.calls[0].args).toMatchObject(rangeParams('2026-10-24', '2026-10-31'))
      const plain = fakeDb([])
      await searchChunks(plain.db, embedder, 'q', { mode })
      expect(Object.keys(plain.calls[0].args)).not.toContain('since_ts')
      expect(Object.keys(plain.calls[0].args)).not.toContain('until_ts')
    }
  })
})

describe('searchChunks', () => {
  const rows = [m('1', 'a', 'one'), m('2', 'a', 'two'), m('3', 'a', 'three'), m('4', 'b', 'the target'), m('5', 'c', 'five')]

  it('vector mode keeps DB order with per-source cap', async () => {
    const { db, calls } = fakeDb(rows)
    const out = await searchChunks(db, embedder, 'q', { limit: 3, perSource: 2 })
    expect(out.map((x) => x.id)).toEqual(['1', '2', '4'])
    expect(calls[0].fn).toBe('match_chunks')
  })

  it('rerank moves the best candidate first and widens the pool', async () => {
    const { db, calls } = fakeDb(rows)
    const out = await searchChunks(db, embedder, 'q', { limit: 3, perSource: 2, rerankPool: 40, scorer: byKeyword })
    expect(out[0].id).toBe('4')
    expect(calls[0].args.match_count).toBe(40)
  })

  it('rerank only reorders the pool; candidates beyond it keep their place', async () => {
    const { db } = fakeDb(rows)
    const out = await searchChunks(db, embedder, 'q', { limit: 5, perSource: 5, rerankPool: 2, scorer: byKeyword })
    expect(out.map((x) => x.id)).toEqual(['1', '2', '3', '4', '5'])
  })
})
