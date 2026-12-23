import { describe, expect, it } from 'vitest'
import { rerank, type PairScorer } from './rerank'
import type { Match } from './store'

const m = (id: string, content: string): Match => ({
  id,
  source_id: `s-${id}`,
  content,
  occurred_at: null,
  source_kind: 'session',
  external_id: id,
  project: 'Lighthouse',
  similarity: 0.5,
})

// Fake scorer: counts query words present in the document.
const overlap: PairScorer = async (query, docs) =>
  docs.map((d) => query.split(' ').filter((w) => d.includes(w)).length)

describe('rerank', () => {
  it('reorders by pair score and records it', async () => {
    const out = await rerank('upgrade twice subscription', [m('a', 'seo titles'), m('b', 'upgrade twice made a subscription'), m('c', 'upgrade button')], {
      scorer: overlap,
    })
    expect(out.map((x) => x.id)).toEqual(['b', 'c', 'a'])
    expect(out[0].rerankScore).toBe(3)
  })

  it('keeps vector order on ties (stable)', async () => {
    const out = await rerank('zzz', [m('a', 'x'), m('b', 'y'), m('c', 'z')], { scorer: overlap })
    expect(out.map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })

  it('refuses unredacted text before scoring', async () => {
    let called = false
    const spy: PairScorer = async (q, d) => {
      called = true
      return d.map(() => 0)
    }
    await expect(rerank('q', [m('a', 'mail dev@example.com')], { scorer: spy })).rejects.toThrow()
    expect(called).toBe(false)
  })

  it('handles empty input', async () => {
    expect(await rerank('q', [], { scorer: overlap })).toEqual([])
  })
})
