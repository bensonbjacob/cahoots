// Story cards straight from the files on disk: read sessions, commits and notes, redact them in memory,
// pick the excerpts that sound like the card, and keep the finished cards in data/cards.json.
// No database, no Docker, no models to download. (The pgvector pipeline is still here: `pnpm cards --db`.)
import type { AskDeps, SearchOptions } from './ask-flow'
import { CARD_SPECS } from './card'
import { saveCard } from './cards-file'
import { ingestProject, loadIngestSources, planProjects, prefetchGitLogs, type IngestSources } from './ingest'
import type { Match } from './store'
import { localDayEnd, localDayStart } from '@/lib/dates/range'

/** More than vector search needs: Claude, not a reranker, picks the best of them. */
export const DIRECT_LIMIT = 20
const PER_SOURCE = 2

/** What people write when each of these moments happens. Matched as whole words, any case. */
export const CARD_PHRASES: Record<string, readonly string[]> = {
  hardest_bug: ['root cause', 'still failing', 'still broken', 'still happening', 'the real bug', 'actual bug', 'turns out', 'turned out', 'finally', 'race condition', 'regression', 'flaky', 'intermittent', 'deadlock', 'memory leak', 'reproduce', 'reproduced', 'wrong theory', 'not the cause', 'every time', 'silently', 'stale cache', 'hours', 'stubborn', 'tried'],
  biggest_launch: ['launched', 'launch', 'went live', 'is live', 'now live', 'goes live', 'shipped', 'released', 'release', 'app store', 'deployed to production', 'in production', 'first deploy', 'open to the public', 'public launch', 'approved', 'v1', '1.0'],
  late_night_fix: ['fixed', 'fix', 'fixes', 'working now', 'finally', 'root cause', 'tests pass', 'all green', 'bug', 'broken', 'crash', 'regression'],
  change_of_plan: ['instead of', 'scrapped', 'scrap', 'switched to', 'switch to', 'dropped', 'rewrite', 'rewrote', 'replaced', 'changed direction', 'start over', 'abandoned', 'no longer', 'different approach', 'simpler', 'reverted', 'decided against', 'decided to'],
  proudest_moment: ['first user', 'first customer', 'first real', 'signed up', 'is live', 'went live', 'people can', 'looks great', 'love it', 'love this', 'amazing', 'beautiful', 'perfect', 'awesome', 'works great', 'it works', 'finished', 'complete', 'demo'],
}

const phrasesFor = (query: string): readonly string[] => {
  const kind = CARD_SPECS.find((s) => s.query === query)?.kind
  if (kind && CARD_PHRASES[kind]) return CARD_PHRASES[kind]
  return [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
}

const phraseRe = (p: string) => new RegExp(`(?<![\\p{L}\\p{N}])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu')

/**
 * Best excerpts for a card: rare phrases count for more than common ones, repeats count less each
 * time (BM25 without the length term, since excerpts are cut to one size), and no session, commit or
 * note gives more than two.
 */
export function rankExcerpts(all: readonly Match[], query: string, opts: Pick<SearchOptions, 'project' | 'since' | 'until' | 'where'>, limit = DIRECT_LIMIT): Match[] {
  const from = opts.since ? localDayStart(opts.since) : -Infinity
  const to = opts.until ? localDayEnd(opts.until) : Infinity
  const pool = all.filter((m) => {
    if (opts.project && m.project !== opts.project) return false
    if (opts.since || opts.until) {
      const t = m.occurred_at ? Date.parse(m.occurred_at) : NaN
      if (!(t >= from && t < to)) return false
    }
    return !opts.where || opts.where(m)
  })
  const scores = new Float64Array(pool.length)
  let best = 0
  for (const re of phrasesFor(query).map(phraseRe)) {
    const hits = pool.map((m) => m.content.match(re)?.length ?? 0)
    const n = hits.filter(Boolean).length
    if (n === 0) continue
    const idf = Math.log(1 + (pool.length - n + 0.5) / (n + 0.5))
    hits.forEach((tf, i) => {
      if (tf > 0) best = Math.max(best, (scores[i] += (idf * tf * 2.2) / (tf + 1.2)))
    })
  }
  const taken = new Map<string, number>()
  const out: Match[] = []
  for (const i of [...scores.keys()].filter((i) => scores[i] > 0).sort((a, b) => scores[b] - scores[a])) {
    const m = pool[i]
    const n = taken.get(m.source_id) ?? 0
    if (n >= PER_SOURCE) continue
    taken.set(m.source_id, n + 1)
    out.push({ ...m, similarity: scores[i] / best })
    if (out.length === limit) break
  }
  return out
}

/**
 * Every excerpt in the range, redacted and past the same privacy gate the database path uses; anything
 * that fails the gate is left out. Call only after the private terms are loaded.
 */
export async function readExcerpts(range: { since?: string; until?: string }, sources?: IngestSources): Promise<Match[]> {
  const src = sources ?? (await loadIngestSources())
  const { projects } = await planProjects(src)
  const gitLog = prefetchGitLogs(projects, src.gitLog, { since: range.since, until: range.until && `${range.until} 23:59:59` })
  const out: Match[] = []
  const quiet = { out: () => {}, err: () => {} }
  for (const p of projects) {
    await ingestProject(p, {
      db: null,
      embedder: undefined as never, // never used without a database
      gitLog,
      ...range,
      io: quiet,
      onClean: (source, chunks) => {
        const id = `${source.kind}:${source.externalId}`
        for (const c of chunks) {
          out.push({ id: `${id}#${c.ordinal}`, source_id: id, content: c.content, occurred_at: c.occurredAt, source_kind: source.kind, external_id: source.externalId, project: source.project, similarity: 0 })
        }
      },
    })
  }
  return out
}

/** The ask flow's search and save, on files. The history is read once and shared by every card. */
export function directBackend(read = readExcerpts): Pick<AskDeps, 'search' | 'insertCard'> {
  const cache = new Map<string, Promise<Match[]>>()
  return {
    search: async (query, opts) => {
      const key = `${opts.since ?? ''}|${opts.until ?? ''}`
      let all = cache.get(key)
      if (!all) cache.set(key, (all = read({ since: opts.since, until: opts.until })))
      return rankExcerpts(await all, query, opts)
    },
    insertCard: async (row) => {
      saveCard(row)
      return { error: null }
    },
  }
}
