// Retrieval eval: hit@k and MRR for vector vs hybrid search over a known-item query set.
// Usage: pnpm tsx scripts/eval-retrieval.mts --file eval/example.json [--k 8] [--pool 40]
// Prints scores and per-query ranks only, never chunk text.
import { readFile } from 'node:fs/promises'
import { localDate, searchChunks, type Match } from '@/lib/rag/store'
import { getEmbeddingProvider } from '@/lib/embed'
import { createServiceClient } from '@/lib/supabase/server'

interface EvalQuery {
  query: string
  /** Expected project. Hits must come from it; set-level `project` (if any) also filters the search. */
  project?: string
  /** Short commit hash; a chunk from this commit is a hit. */
  commit?: string
  /** YYYY-MM-DD in the computer's time zone (notes are stored at local noon); any session or note chunk on this date is a hit. */
  date?: string
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i === -1 ? fallback : process.argv[i + 1]
}

const USAGE = `Usage: pnpm tsx scripts/eval-retrieval.mts --file <set.json> [--k 8] [--pool 40]

--file is required. A set is a JSON file you write from your own history:
  { "project": "optional, filters the search", "queries": [
    { "query": "a paraphrase of something you did", "commit": "short hash", "date": "YYYY-MM-DD" } ] }
Each query needs a commit and/or a date (project is optional per query too).
A hit is a chunk from that commit, or a session or note from that date.
See eval/example.json for the format.`

if (process.argv.indexOf('--file') === -1 || !process.argv[process.argv.indexOf('--file') + 1]) {
  console.error(USAGE)
  process.exit(1)
}
const file = arg('file', '')
const k = Number(arg('k', '8'))
const pool = Number(arg('pool', '40'))
let set: { project?: string; queries: EvalQuery[] }
try {
  set = JSON.parse(await readFile(file, 'utf8'))
  if (!Array.isArray(set.queries) || set.queries.length === 0) throw new Error('"queries" must be a non-empty array')
} catch (e) {
  console.error(`Could not read an eval set from ${file}: ${(e as Error).message}\n\n${USAGE}`)
  process.exit(1)
}

export function isHit(m: Match, q: EvalQuery): boolean {
  if (q.project && m.project !== q.project) return false
  if (q.commit && m.source_kind === 'commit' && m.external_id.split(':')[1]?.startsWith(q.commit)) return true
  if (q.date && m.source_kind !== 'commit' && localDate(m.occurred_at) === q.date) return true
  return false
}

const db = createServiceClient()
const embedder = getEmbeddingProvider()
const results: Record<string, { hits: number; rr: number; ranks: (number | null)[] }> = {}

// Hybrid at several keyword weights: 1 = equal-weight RRF.
const variants = [
  { name: 'vector', mode: 'vector' as const, keywordWeight: undefined, rerankPool: undefined },
  ...[1, 0.25].map((w) => ({ name: `hybrid@${w}`, mode: 'hybrid' as const, keywordWeight: w, rerankPool: undefined })),
  { name: 'vector+rerank', mode: 'vector' as const, keywordWeight: undefined, rerankPool: pool },
  { name: 'hybrid@.25+rr', mode: 'hybrid' as const, keywordWeight: 0.25, rerankPool: pool },
]
for (const { name, mode, keywordWeight, rerankPool } of variants) {
  const r = { hits: 0, rr: 0, ranks: [] as (number | null)[] }
  for (const q of set.queries) {
    const matches = await searchChunks(db, embedder, q.query, { project: set.project, limit: k, perSource: 2, mode, keywordWeight, rerankPool })
    const idx = matches.findIndex((m) => isHit(m, q))
    r.ranks.push(idx === -1 ? null : idx + 1)
    if (idx !== -1) {
      r.hits++
      r.rr += 1 / (idx + 1)
    }
  }
  results[name] = r
}

const n = set.queries.length
console.log(`${n} queries, k=${k}, embedder ${embedder.id}\n`)
for (const [mode, r] of Object.entries(results)) {
  console.log(`${mode.padEnd(14)} hit@${k} ${(r.hits / n).toFixed(2)}  MRR ${(r.rr / n).toFixed(3)}`)
}
console.log(`\nper-query rank (${Object.keys(results).join(' / ')}):`)
set.queries.forEach((q, i) =>
  console.log(`  ${Object.values(results).map((r) => String(r.ranks[i] ?? '-').padStart(2)).join(' / ')}  ${q.query}`),
)
