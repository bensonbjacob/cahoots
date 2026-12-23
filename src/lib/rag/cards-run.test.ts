import { describe, expect, it } from 'vitest'
import { CARD_KINDS } from '@/lib/setup/pipeline'
import { cardRunArgs, runCards } from './cards-run'

describe('cardRunArgs', () => {
  it('runs every card kind with the flags forwarded', () => {
    const runs = cardRunArgs(['--since', '2026-01-01', '--until', '2026-06-30'])
    expect(runs.map((r) => r[1])).toEqual([...CARD_KINDS])
    expect(runs[0]).toEqual(['--card', 'hardest_bug', '--since', '2026-01-01', '--until', '2026-06-30'])
  })

  it('forwards --allow-no-private-terms to every card', () => {
    expect(cardRunArgs(['--allow-no-private-terms']).every((r) => r.includes('--allow-no-private-terms'))).toBe(true)
  })

  it('rejects a bad date before any card runs', () => {
    expect(() => cardRunArgs(['--since', '2026-13-01'])).toThrow('--since needs a date')
  })

  it('rejects --card and --query', () => {
    expect(() => cardRunArgs(['--card', 'hardest_bug'])).toThrow('writes every card')
    expect(() => cardRunArgs(['--query', 'x'])).toThrow('writes every card')
  })
})

describe('runCards', () => {
  const runs = [['--card', 'a'], ['--card', 'b'], ['--card', 'c']]

  it('runs every card and returns 0 when all succeed', async () => {
    const seen: string[] = []
    expect(await runCards(runs, async (a) => (seen.push(a[1]), 0), () => {})).toBe(0)
    expect(seen).toEqual(['a', 'b', 'c'])
  })

  it('keeps going after a card that throws, reports it, and returns 1', async () => {
    const seen: string[] = []
    const errors: string[] = []
    const code = await runCards(
      runs,
      async (a) => {
        seen.push(a[1])
        if (a[1] === 'b') throw new Error('assertClean: unredacted content found (private)')
        return 0
      },
      (kind, e) => errors.push(`${kind}: ${(e as Error).message}`),
    )
    expect(code).toBe(1)
    expect(seen).toEqual(['a', 'b', 'c'])
    expect(errors).toEqual(['b: assertClean: unredacted content found (private)'])
  })

  it('returns 1 when a card exits non-zero without throwing', async () => {
    expect(await runCards(runs, async (a) => (a[1] === 'c' ? 1 : 0), () => {})).toBe(1)
  })

  it('reports each card as it finishes, thrown or not', async () => {
    const done: [string, boolean][] = []
    await runCards(
      runs,
      async (a) => {
        if (a[1] === 'b') throw new Error('boom')
        return a[1] === 'c' ? 1 : 0
      },
      () => {},
      (kind, ok) => done.push([kind, ok]),
    )
    expect(done).toEqual([['a', true], ['b', false], ['c', false]])
  })
})
