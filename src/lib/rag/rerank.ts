import { loadTransformers } from '@/lib/embed/transformers'
import { assertClean } from '@/lib/redact'
import type { Match } from './store'

/** Scores (query, doc) pairs; higher = more relevant. */
export type PairScorer = (query: string, docs: string[]) => Promise<number[]>

// bge-reranker-base cross-encoder via transformers.js, on-device (only weights are downloaded).
// It reads query and chunk together, so it catches paraphrases a bi-encoder ranks too low.
const RERANK_MODEL = 'Xenova/bge-reranker-base'
const BATCH = 16

interface Loaded {
  tok: (a: string[], o: { text_pair: string[]; padding: boolean; truncation: boolean }) => Promise<unknown>
  model: (inputs: unknown) => Promise<{ logits: { tolist(): unknown } }>
}
let loaded: Promise<Loaded> | null = null

async function load(): Promise<Loaded> {
  loaded ??= loadTransformers().then(async ({ AutoTokenizer, AutoModelForSequenceClassification }) => {
    const tok = await AutoTokenizer.from_pretrained(RERANK_MODEL)
    const model = await AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL, { dtype: 'q8' })
    return { tok: tok as unknown as Loaded['tok'], model: model as unknown as Loaded['model'] }
  })
  return loaded
}

export const crossEncoder: PairScorer = async (query, docs) => {
  const { tok, model } = await load()
  const scores: number[] = []
  for (let i = 0; i < docs.length; i += BATCH) {
    const batch = docs.slice(i, i + BATCH)
    const inputs = await tok(Array(batch.length).fill(query), { text_pair: batch, padding: true, truncation: true })
    const { logits } = await model(inputs)
    scores.push(...(logits.tolist() as number[][]).map((r) => r[0]))
  }
  return scores
}

export type Reranked = Match & { rerankScore: number }

/** Re-sort candidates by cross-encoder score; ties keep their incoming (vector) order. */
export async function rerank(query: string, matches: Match[], opts: { scorer?: PairScorer } = {}): Promise<Reranked[]> {
  if (matches.length === 0) return []
  assertClean(query)
  for (const m of matches) assertClean(m.content)
  const scores = await (opts.scorer ?? crossEncoder)(query, matches.map((m) => m.content))
  return matches
    .map((m, i) => ({ ...m, rerankScore: scores[i], i }))
    .sort((a, b) => b.rerankScore - a.rerankScore || a.i - b.i)
    .map(({ i: _i, ...rest }) => rest)
}
