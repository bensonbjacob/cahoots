import { describe, expect, it, vi } from 'vitest'
import { resolveProjectNames, parseAskArgs, resolveTimeZone, retrievalFilter, retrievalOptions, runAsk, type AskArgs, type AskDeps, type CardRow } from './ask-flow'
import { systemTimeZone } from '@/lib/stats'
import { AuthenticationError } from '@anthropic-ai/sdk'
import { CARD_SPECS, INVALID_KEY_MESSAGE, MISSING_KEY_MESSAGE, writeCard, type CardClient } from './card'
import type { Match } from './store'

const m = (p: Partial<Match>): Match => ({
  id: 'c1',
  source_id: 's1',
  content: 'the build kept failing until the cache key changed',
  occurred_at: '2026-09-16T07:30:00.000Z',
  source_kind: 'session',
  external_id: 'session-abc',
  project: 'Lighthouse',
  similarity: 0.5,
  ...p,
})

const MATCHES = [m({}), m({ id: 'c2', source_id: 's2', source_kind: 'commit', external_id: 'deadbeef', occurred_at: null })]

const GOOD = { title: 'The cache that lied', body: 'You chased a flaky build for hours, then fixed the cache key.', citedExcerptIds: ['E2'], peopleNamed: [] }
const REJECTED_BODY = 'You fixed it, read more at example.com today.'
const BAD = { ...GOOD, body: REJECTED_BODY }

type ParseFn = CardClient['beta']['messages']['parse']

function fakeClient(...outputs: unknown[]) {
  const parse = vi.fn()
  for (const out of outputs) {
    if (out instanceof Error) parse.mockRejectedValueOnce(out)
    else parse.mockResolvedValueOnce({ stop_reason: 'end_turn', parsed_output: out, model: 'claude-opus-5-5-fallback' })
  }
  const client: CardClient = { beta: { messages: { parse: parse as unknown as ParseFn } } }
  return { client, parse }
}

function setup(opts: { argv?: string[]; matches?: Match[]; key?: string | undefined; outputs?: unknown[]; insertError?: string; extra?: Partial<AskArgs> } = {}) {
  const { client, parse } = fakeClient(...(opts.outputs ?? [GOOD]))
  const out: string[] = []
  const err: string[] = []
  const inserted: CardRow[] = []
  const search = vi.fn(async () => opts.matches ?? MATCHES)
  const deps: AskDeps = {
    search,
    writeCard: (spec, matches, apiKey, model, names, terms) => writeCard(spec, matches, apiKey, client, model, names, terms),
    insertCard: async (row) => {
      inserted.push(row)
      return { error: opts.insertError ? { message: opts.insertError } : null }
    },
    getKey: () => ('key' in opts ? opts.key : 'sk-test'),
    log: (s) => out.push(s),
    error: (s) => err.push(s),
  }
  const args = { ...parseAskArgs(opts.argv ?? ['--card', 'hardest_bug']), terms: null, ...opts.extra }
  return { deps, args, out, err, inserted, search, parse, all: () => [...out, ...err].join('\n') }
}

describe('parseAskArgs / retrievalOptions', () => {
  it('defaults to hybrid 0.25 with a rerank pool of 120 across all projects', () => {
    const o = retrievalOptions(parseAskArgs(['--card', 'hardest_bug']))
    expect(o).toEqual({ mode: 'hybrid', keywordWeight: 0.25, rerankPool: 120 })
  })

  it('uses a rerank pool of 40 when scoped to one project', () => {
    expect(retrievalOptions(parseAskArgs(['--query', 'x', '--project', 'Lighthouse'])).rerankPool).toBe(40)
  })

  it('--vector opts out of hybrid and rerank', () => {
    const o = retrievalOptions(parseAskArgs(['--card', 'hardest_bug', '--vector', '--project', 'X']))
    expect(o).toEqual({ mode: 'vector', keywordWeight: undefined, rerankPool: undefined })
  })

  it('--since/--until are parsed and validated like ingest; absent means no range', () => {
    const none = parseAskArgs(['--card', 'hardest_bug'])
    expect(none.since).toBeUndefined()
    expect(none.until).toBeUndefined()
    const r = parseAskArgs(['--card', 'hardest_bug', '--since', '2026-10-24', '--until', '2026-11-23'])
    expect([r.since, r.until]).toEqual(['2026-10-24', '2026-11-23'])
    expect(() => parseAskArgs(['--since', 'last week'])).toThrow(/--since needs a date/)
    expect(() => parseAskArgs(['--until', '2026-02-30'])).toThrow(/--until needs a date/)
    expect(() => parseAskArgs(['--since'])).toThrow(/--since needs a date/)
    expect(() => parseAskArgs(['--since', '2026-05-02', '--until', '2026-05-01'])).toThrow(/--since is after --until/)
  })

  it('--model picks the card model, defaulting to Sonnet 5.5', () => {
    expect(parseAskArgs(['--card', 'hardest_bug']).model).toBe('claude-sonnet-5-5')
    expect(parseAskArgs(['--card', 'hardest_bug', '--model', 'haiku']).model).toBe('claude-haiku-5-5')
    expect(() => parseAskArgs(['--model', 'gpt-5'])).toThrow(/haiku, sonnet or opus/)
  })

  it("--tz sets the late-night zone; without it the computer's zone is used", () => {
    expect(parseAskArgs(['--card', 'late_night_fix', '--tz', 'Asia/Tokyo']).timeZone).toBe('Asia/Tokyo')
    expect(parseAskArgs(['--card', 'late_night_fix']).timeZone).toBe(systemTimeZone())
    expect(resolveTimeZone(undefined)).toBe(systemTimeZone())
    expect(() => parseAskArgs(['--tz', 'Not/A_Zone'])).toThrow(/Unknown time zone/)
  })

  it('the search filter reads hours in the --tz zone', async () => {
    // 17:30Z is 02:30 in Tokyo and 13:30 in New York.
    const at = m({ occurred_at: '2026-09-16T17:30:00.000Z' })
    const where = async (tz: string) => {
      const s = setup({ argv: ['--card', 'late_night_fix', '--tz', tz] })
      await runAsk(s.args, s.deps)
      return ((s.search.mock.calls[0] as unknown[])[1] as { where: (m: unknown) => boolean }).where
    }
    expect((await where('Asia/Tokyo'))(at)).toBe(true)
    expect((await where('America/New_York'))(at)).toBe(false)
  })
})

describe('runAsk', () => {
  it('passes the default retrieval options to search', async () => {
    const s = setup({ argv: ['--card', 'hardest_bug', '--project', 'Lighthouse'] })
    await runAsk(s.args, s.deps)
    expect(s.search).toHaveBeenCalledTimes(1)
    expect(s.search).toHaveBeenCalledWith(expect.stringContaining('stubborn bug'), {
      project: 'Lighthouse',
      limit: 8,
      mode: 'hybrid',
      keywordWeight: 0.25,
      rerankPool: 40,
      where: undefined,
    })
  })

  it('passes vector options and the late-night filter to search', async () => {
    const s = setup({ argv: ['--card', 'late_night_fix', '--vector'] })
    await runAsk(s.args, s.deps)
    const opts = (s.search.mock.calls[0] as unknown[])[1] as Record<string, unknown>
    expect(opts).toMatchObject({ project: undefined, limit: 8, mode: 'vector', keywordWeight: undefined, rerankPool: undefined })
    expect(typeof opts.where).toBe('function')
  })

  it('a custom --query becomes the search query', async () => {
    const s = setup({ argv: ['--query', 'what was the hardest bug?'] })
    await runAsk(s.args, s.deps)
    expect(s.search).toHaveBeenCalledWith('what was the hardest bug?', expect.anything())
    expect(s.inserted[0]).toMatchObject({ kind: 'custom', query: 'what was the hardest bug?' })
  })

  it('an unknown or missing card prints usage and exits 1 without searching', async () => {
    for (const argv of [['--card', 'nope'], []]) {
      const s = setup({ argv })
      expect(await runAsk(s.args, s.deps)).toBe(1)
      expect(s.err.join('\n')).toMatch(/^Pass --query "\.\.\." or --card one of: hardest_bug, /)
      expect(s.search).not.toHaveBeenCalled()
    }
  })

  it('inserts a valid card once with citations, model and query', async () => {
    const s = setup()
    expect(await runAsk(s.args, s.deps)).toBe(0)
    expect(s.parse).toHaveBeenCalledTimes(1)
    expect(s.inserted).toEqual([
      {
        kind: 'hardest_bug',
        title: GOOD.title,
        body: GOOD.body,
        citations: [{ chunkId: 'c2', sourceKind: 'commit', externalId: 'deadbeef', project: 'Lighthouse', occurredAt: null }],
        query: expect.stringContaining('stubborn bug'),
        model: 'claude-opus-5-5-fallback',
      },
    ])
    expect(s.out.join('\n')).toContain(`== ${GOOD.title} ==\n${GOOD.body}\n`)
    expect(s.out).toContain('  cites commit Lighthouse  deadbeef')
  })

  it('lists the retrieved excerpts, with content only under --show-excerpts', async () => {
    const plain = setup()
    await runAsk(plain.args, plain.deps)
    expect(plain.out).toContain('E1  0.500  session  Lighthouse  2026-09-16  session-abc')
    expect(plain.all()).not.toContain('cache key changed')

    const shown = setup({ argv: ['--card', 'hardest_bug', '--show-excerpts'] })
    await runAsk(shown.args, shown.deps)
    expect(shown.all()).toContain('    the build kept failing until the cache key changed')
  })

  it('retries a rejected card exactly once, then succeeds', async () => {
    const s = setup({ outputs: [BAD, GOOD] })
    expect(await runAsk(s.args, s.deps)).toBe(0)
    expect(s.parse).toHaveBeenCalledTimes(2)
    expect(s.err).toContain('\nCard output rejected (url), retrying once.')
    expect(s.inserted).toHaveLength(1)
    expect(s.all()).not.toContain(REJECTED_BODY)
  })

  it('gives up after two rejections, writes nothing and never logs the rejected text', async () => {
    const s = setup({ outputs: [BAD, { ...GOOD, peopleNamed: ['Someone Real'] }, GOOD] })
    expect(await runAsk(s.args, s.deps)).toBe(1)
    expect(s.parse).toHaveBeenCalledTimes(2)
    expect(s.err).toEqual(['\nCard output rejected (url), retrying once.', '\nCard output rejected (person_name).', 'Gave up after 2 attempts; no card written.'])
    expect(s.inserted).toEqual([])
    expect(s.all()).not.toContain(REJECTED_BODY)
    expect(s.all()).not.toContain('Someone Real')
  })

  it('a key the API rejects says so plainly, exits 1 and does not retry or write', async () => {
    const rejected = new AuthenticationError(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'invalid x-api-key', new Headers())
    const s = setup({ outputs: [rejected, GOOD] })
    expect(await runAsk(s.args, s.deps)).toBe(1)
    expect(s.parse).toHaveBeenCalledTimes(1)
    expect(s.err).toEqual([`\n${INVALID_KEY_MESSAGE} No card written.`])
    expect(s.inserted).toEqual([])
    expect(s.all()).not.toContain('sk-test')
  })

  it('zero excerpts for a time-filtered spec gives the late-night message and exits 1', async () => {
    const s = setup({ argv: ['--card', 'late_night_fix', '--project', 'Lighthouse', '--tz', 'America/New_York'], matches: [] })
    expect(await runAsk(s.args, s.deps)).toBe(1)
    expect(s.err).toEqual([
      '\nNot enough late-night excerpts: nothing matched "fixed it, finally working, the fix landed, tests pass now" between 0:00 and 5:00 local time (America/New_York) in Lighthouse. No card written.',
    ])
    expect(s.parse).not.toHaveBeenCalled()
    expect(s.inserted).toEqual([])
  })

  it('zero excerpts otherwise says nothing matched and exits 1', async () => {
    const s = setup({ argv: ['--query', 'nothing here'], matches: [] })
    expect(await runAsk(s.args, s.deps)).toBe(1)
    expect(s.err).toEqual(['\nNo excerpts matched "nothing here". No card written.'])
    expect(s.parse).not.toHaveBeenCalled()
  })

  it('without a key prints retrieval results and MISSING_KEY_MESSAGE, writes nothing, exits 0', async () => {
    const s = setup({ key: undefined })
    expect(await runAsk(s.args, s.deps)).toBe(0)
    expect(s.search).toHaveBeenCalledTimes(1)
    expect(s.out).toContain('E2  0.500  commit  Lighthouse    deadbeef')
    expect(s.out).toContain(`\n${MISSING_KEY_MESSAGE} Retrieval only, no card written.`)
    expect(s.parse).not.toHaveBeenCalled()
    expect(s.inserted).toEqual([])
  })

  it('non-rejection errors from writing propagate without a retry', async () => {
    const s = setup({ outputs: [new Error('overloaded'), GOOD] })
    await expect(runAsk(s.args, s.deps)).rejects.toThrow('overloaded')
    expect(s.parse).toHaveBeenCalledTimes(1)
    expect(s.inserted).toEqual([])
  })

  it('a model refusal propagates', async () => {
    const s = setup()
    s.parse.mockReset().mockResolvedValueOnce({ stop_reason: 'refusal', parsed_output: null, model: 'm' })
    await expect(runAsk(s.args, s.deps)).rejects.toThrow('declined by the model')
  })

  it('an insert error propagates', async () => {
    const s = setup({ insertError: 'permission denied' })
    await expect(runAsk(s.args, s.deps)).rejects.toThrow('insert card: permission denied')
  })

  it('prints token usage and an estimated cost for the written card', async () => {
    const s = setup()
    s.parse.mockReset().mockResolvedValueOnce({
      stop_reason: 'end_turn',
      parsed_output: GOOD,
      model: 'claude-opus-5-5',
      usage: { input_tokens: 12_000, output_tokens: 900, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    })
    expect(await runAsk(s.args, s.deps)).toBe(0)
    // Sonnet 5.5: 12,000 x $2/M + 900 x $10/M = $0.024 + $0.009 = $0.033
    expect(s.all()).toContain('tokens: 12,000 in, 900 out, about $0.03')
  })

  it('sends the chosen model and prices the card at its rates', async () => {
    const s = setup({ argv: ['--card', 'hardest_bug', '--model', 'opus'] })
    s.parse.mockReset().mockResolvedValueOnce({
      stop_reason: 'end_turn',
      parsed_output: GOOD,
      model: 'claude-opus-5-5',
      usage: { input_tokens: 12_000, output_tokens: 900, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    })
    expect(await runAsk(s.args, s.deps)).toBe(0)
    expect(s.parse.mock.calls[0][0].model).toBe('claude-opus-5-5')
    // Opus 5.5: 12,000 x $4/M + 900 x $20/M = $0.066
    expect(s.all()).toContain('about $0.07')
  })

  it('prints no usage line when the response has none', async () => {
    const s = setup()
    await runAsk(s.args, s.deps)
    expect(s.all()).not.toContain('tokens:')
  })
})

describe('project names', () => {
  const names = { renames: [{ from: 'Lighthouse', to: 'Beacon' }], hidden: ['secret-site'], spellings: { Beacon: ['Lighthouse'] } }

  it("leaves hidden projects' excerpts out of retrieval, keeping the spec's own filter", () => {
    const bug = CARD_SPECS.find((c) => c.kind === 'hardest_bug')!
    const late = CARD_SPECS.find((c) => c.kind === 'late_night_fix')!
    expect(retrievalFilter(bug)).toBeUndefined()
    expect(retrievalFilter(bug, names)!(m({ project: 'Secret Site' }))).toBe(false)
    expect(retrievalFilter(bug, names)!(m({}))).toBe(true)
    const lateFilter = retrievalFilter(late, names, 'America/New_York')!
    expect(lateFilter(m({ occurred_at: '2026-09-16T06:30:00.000Z' }))).toBe(true) // 02:30 New York
    expect(lateFilter(m({ occurred_at: '2026-09-16T20:00:00.000Z' }))).toBe(false)
    expect(lateFilter(m({ project: 'secret-site' }))).toBe(false)
  })

  it('sends the chosen project names to the model', async () => {
    const s = setup()
    await runAsk({ ...s.args, names }, s.deps)
    const sent = JSON.stringify(s.parse.mock.calls[0][0])
    expect(sent).toContain('project=\\"Beacon\\"')
    expect(sent).not.toContain('Lighthouse')
    expect((s.search.mock.calls[0] as unknown[])[1]).toHaveProperty('where')
  })
})

describe('private terms and --project matching', () => {
  it('parses --allow-no-private-terms', () => {
    expect(parseAskArgs(['--card', 'hardest_bug']).allowNoTerms).toBe(false)
    expect(parseAskArgs(['--card', 'hardest_bug', '--allow-no-private-terms']).allowNoTerms).toBe(true)
  })

  it('the card request is built without terms only when the args say null', async () => {
    const t = setup({ extra: { terms: undefined } })
    await expect(runAsk(t.args, t.deps)).rejects.toThrow(/private terms/)
    expect(t.parse).not.toHaveBeenCalled()
  })

  const names = { renames: [{ from: 'stormglass', to: 'Storm Glass' }], hidden: [], spellings: { 'Storm Glass': ['stormglass', 'storm-glass'] } }

  it('resolves --project squashed, against stored names, display names and old spellings', () => {
    expect(resolveProjectNames('STORM_GLASS', names).sort()).toEqual(['storm-glass', 'stormglass'])
    expect(resolveProjectNames('storm glass', names).sort()).toEqual(['storm-glass', 'stormglass'])
    expect(resolveProjectNames('Lighthouse', names)).toEqual(['Lighthouse'])
    expect(resolveProjectNames('Storm Glass')).toEqual(['Storm Glass'])
  })

  it('searches every stored spelling and keeps the best eight overall', async () => {
    const t = setup({ argv: ['--card', 'hardest_bug', '--project', 'Storm-Glass'], extra: { names } })
    t.search.mockImplementation((async (_q: string, o: { project?: string }) => [m({ id: o.project!, project: o.project!, similarity: o.project === 'stormglass' ? 0.9 : 0.4 })]) as never)
    await runAsk(t.args, t.deps)
    expect(t.search.mock.calls.map((c) => (c as unknown as [string, { project: string }])[1].project).sort()).toEqual(['storm-glass', 'stormglass'])
    expect(t.out.join('\n')).toMatch(/E1 +0\.900/)
  })

  it('reports how many excerpts were held back for a hidden project', async () => {
    const t = setup({
      matches: [m({ id: 'a', content: 'borrowed from moon base' }), m({ id: 'b', external_id: 'bbb' })],
      outputs: [{ ...GOOD, citedExcerptIds: ['E1'] }],
      extra: { names: { renames: [], hidden: ['moon base'], spellings: {} } },
    })
    expect(await runAsk(t.args, t.deps)).toBe(0)
    expect(t.out.join('\n')).toContain('1 excerpt held back')
  })
  it('says so plainly and exits 1 when every excerpt is held back for a hidden project', async () => {
    const t = setup({
      matches: [m({ id: 'a', content: 'borrowed from moon base' }), m({ id: 'b', content: 'moon base again', external_id: 'bbb' })],
      extra: { names: { renames: [], hidden: ['moon base'], spellings: {} } },
    })
    expect(await runAsk(t.args, t.deps)).toBe(1)
    expect(t.parse).not.toHaveBeenCalled()
    expect(t.err.join('\n')).toContain('No excerpts left after holding back hidden projects')
    expect(t.err.join('\n')).not.toContain('moon base')
    expect(t.inserted).toEqual([])
  })
})
