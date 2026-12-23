import { CARD_SPECS, CardRejectedError, InvalidKeyError, NoExcerptsLeftError, estimateCostUsd, isHiddenProject, MISSING_KEY_MESSAGE, resolveCardModel, specFilter, type CardModel, type CardSpec, type WrittenCard } from './card'
import type { PrivateTerms } from '@/lib/redact'
import type { NameMap } from '@/lib/projects/catalog'
import { systemTimeZone } from '@/lib/stats'
import type { Match } from './store'

export interface AskArgs {
  cardKind?: string
  query?: string
  project?: string
  /** YYYY-MM-DD, same reading as ingest: only excerpts from this day (UTC midnight) on. */
  since?: string
  /** YYYY-MM-DD, inclusive of the whole day. */
  until?: string
  showExcerpts: boolean
  plainVector: boolean
  model: CardModel
  /** Zone for the late-night card's hours; defaults to the computer's. */
  timeZone?: string
  /** The user's project names: renames are used in excerpts, hidden projects are never retrieved. */
  names?: NameMap
  /** Compiled private terms the card request is checked against; null only with --allow-no-private-terms. */
  terms?: PrivateTerms | null
  allowNoTerms?: boolean
}

export function parseAskArgs(argv: string[]): AskArgs {
  const arg = (name: string) => {
    const i = argv.indexOf(`--${name}`)
    return i === -1 ? undefined : argv[i + 1]
  }
  const since = dateArg(argv, 'since')
  const until = dateArg(argv, 'until')
  if (since && until && since > until) throw new Error('--since is after --until')
  return {
    cardKind: arg('card'),
    query: arg('query'),
    project: arg('project'),
    since,
    until,
    showExcerpts: argv.includes('--show-excerpts'),
    plainVector: argv.includes('--vector'),
    model: resolveCardModel(arg('model')),
    timeZone: resolveTimeZone(arg('tz')),
    allowNoTerms: argv.includes('--allow-no-private-terms'),
  }
}

function dateArg(argv: string[], name: 'since' | 'until'): string | undefined {
  const i = argv.indexOf(`--${name}`)
  if (i === -1) return undefined
  const raw = argv[i + 1]
  const d = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : null
  if (!raw || !d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) throw new Error(`--${name} needs a date like 2026-01-31`)
  return raw
}

/** `--tz` value, or the computer's zone when absent. Throws on a zone Intl does not know. */
export function resolveTimeZone(name: string | undefined): string {
  if (name === undefined) return systemTimeZone()
  if (systemTimeZone(() => name) !== name) throw new Error(`Unknown time zone "${name}". Use an IANA name like Europe/Berlin.`)
  return name
}

export interface RetrievalOptions {
  mode: 'hybrid' | 'vector'
  keywordWeight?: number
  rerankPool?: number
}

// Default retrieval = best on the eval (2026-10-14): hybrid with keyword weight 0.25, then the
// local cross-encoder. Pool 40 when scoped to one project, 120 across the whole corpus (the
// story and cross-project sets gain at 120; the single-project set loses). --vector opts out.
export function retrievalOptions(args: Pick<AskArgs, 'plainVector' | 'project'>): RetrievalOptions {
  if (args.plainVector) return { mode: 'vector', keywordWeight: undefined, rerankPool: undefined }
  return { mode: 'hybrid', keywordWeight: 0.25, rerankPool: args.project ? 40 : 120 }
}

export function resolveSpec(args: Pick<AskArgs, 'cardKind' | 'query'>): CardSpec | undefined {
  if (args.cardKind) return CARD_SPECS.find((s) => s.kind === args.cardKind)
  if (args.query) return { kind: 'custom', query: args.query, brief: `Answer as a card: ${args.query}` }
  return undefined
}

export interface SearchOptions extends RetrievalOptions {
  project?: string
  since?: string
  until?: string
  limit: number
  where?: (m: Match) => boolean
}

/** The spec's own filter plus, when names are given, no excerpts from hidden projects. */
export function retrievalFilter(spec: CardSpec, names?: NameMap, timeZone?: string): ((m: Match) => boolean) | undefined {
  const own = specFilter(spec, timeZone)
  if (!names || names.hidden.length === 0) return own
  return (m) => !isHiddenProject(m.project, names) && (!own || own(m))
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * Stored project names a `--project` value means, read the way ingest reads it (case, spacing and
 * punctuation ignored) against the stored names, their renames and display names. An unknown value
 * is passed through untouched.
 */
export function resolveProjectNames(project: string, names?: NameMap): string[] {
  const key = squash(project)
  const found = new Set<string>()
  if (key === '' || !names) return [project]
  const stored = new Set<string>([...names.renames.map((r) => r.from), ...Object.values(names.spellings).flat()])
  for (const r of names.renames) if (squash(r.to) === key) found.add(r.from)
  for (const [display, olds] of Object.entries(names.spellings)) if (squash(display) === key) for (const o of olds) found.add(o)
  for (const n of stored) if (squash(n) === key) found.add(n)
  return found.size === 0 ? [project] : [...found]
}

export type CardRow = Pick<WrittenCard, 'kind' | 'title' | 'body' | 'citations' | 'query' | 'model'>

export interface AskDeps {
  search: (query: string, opts: SearchOptions) => Promise<Match[]>
  writeCard: (spec: CardSpec, matches: Match[], apiKey: string, model: CardModel, names?: NameMap, terms?: PrivateTerms | null) => Promise<WrittenCard>
  insertCard: (row: CardRow) => Promise<{ error: { message: string } | null }>
  getKey: () => string | undefined
  log: (line: string) => void
  error: (line: string) => void
}

/** Runs the ask CLI flow and returns its exit code. */
export async function runAsk(args: AskArgs, deps: AskDeps): Promise<number> {
  const spec = resolveSpec(args)
  if (!spec) {
    deps.error(`Pass --query "..." or --card one of: ${CARD_SPECS.map((s) => s.kind).join(', ')}`)
    return 1
  }

  const { project } = args
  const retrieval = retrievalOptions(args)
  const where = retrievalFilter(spec, args.names, args.timeZone)
  const scopes = project ? resolveProjectNames(project, args.names) : [undefined]
  const found = await Promise.all(scopes.map((p) => deps.search(spec.query, { project: p, since: args.since, until: args.until, limit: 8, ...retrieval, where })))
  const matches = found.length === 1 ? found[0] : found.flat().sort((a, b) => b.similarity - a.similarity).slice(0, 8)

  if (matches.length === 0) {
    const why = spec.localHours
      ? `Not enough late-night excerpts: nothing matched "${spec.query}" between ${spec.localHours[0]}:00 and ${spec.localHours[1]}:00 local time (${args.timeZone ?? systemTimeZone()})`
      : `No excerpts matched "${spec.query}"`
    deps.error(`\n${why}${project ? ` in ${project}` : ''}. No card written.`)
    return 1
  }

  deps.log(`\n${matches.length} excerpts for "${spec.query}"${project ? ` in ${project}` : ''}:\n`)
  matches.forEach((m, i) => {
    deps.log(`E${i + 1}  ${m.similarity.toFixed(3)}  ${m.source_kind}  ${m.project}  ${m.occurred_at?.slice(0, 10) ?? ''}  ${m.external_id}`)
    if (args.showExcerpts) deps.log(m.content.slice(0, 600).replace(/^/gm, '    ') + '\n')
  })

  const apiKey = deps.getKey()
  if (!apiKey) {
    deps.log(`\n${MISSING_KEY_MESSAGE} Retrieval only, no card written.`)
    return 0
  }

  // Rejected output is never printed: only the reason category.
  let card: WrittenCard | undefined
  for (let attempt = 1; attempt <= 2 && !card; attempt++) {
    try {
      card = await deps.writeCard(spec, matches, apiKey, args.model, args.names, args.terms)
    } catch (err) {
      if (err instanceof InvalidKeyError) {
        deps.error(`\n${err.message} No card written.`)
        return 1
      }
      if (err instanceof NoExcerptsLeftError) {
        deps.error('\nNo excerpts left after holding back hidden projects; unhide a project or widen the date range. No card written.')
        return 1
      }
      if (!(err instanceof CardRejectedError)) throw err
      deps.error(`\nCard output rejected (${err.reason})${attempt === 1 ? ', retrying once.' : '.'}`)
    }
  }
  if (!card) {
    deps.error('Gave up after 2 attempts; no card written.')
    return 1
  }

  const { error } = await deps.insertCard({
    kind: card.kind,
    title: card.title,
    body: card.body,
    citations: card.citations,
    query: card.query,
    model: card.model,
  })
  if (error) throw new Error(`insert card: ${error.message}`)
  if (card.droppedHidden) deps.log(`\n${card.droppedHidden} excerpt${card.droppedHidden === 1 ? '' : 's'} held back for mentioning a hidden project.`)
  deps.log(`\n== ${card.title} ==\n${card.body}\n`)
  for (const c of card.citations) deps.log(`  cites ${c.sourceKind} ${c.project} ${c.occurredAt?.slice(0, 10) ?? ''} ${c.externalId}`)
  if (card.usage) {
    const u = card.usage
    const n = (x: number) => x.toLocaleString('en-US')
    const cached = u.cacheReadTokens ? `, ${n(u.cacheReadTokens)} cached` : ''
    deps.log(`  tokens: ${n(u.inputTokens)} in, ${n(u.outputTokens)} out${cached}, about $${estimateCostUsd(u, args.model).toFixed(2)}`)
  }
  return 0
}
