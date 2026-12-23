import { assertClean } from '@/lib/redact'
import { loadTransformers } from './transformers'
import { createVoyageProvider } from './voyage'

export interface EmbeddingProvider {
  /** Stored in chunks.embedding_model; queries only match vectors from the same model. */
  id: string
  dims: number
  embedDocuments(texts: string[]): Promise<number[][]>
  embedQuery(text: string): Promise<number[]>
}

// bge-small-en-v1.5 via transformers.js: runs fully on this machine (only the model
// weights are downloaded). 384 dims, 512-token input window, so chunks stay ~2k chars.
const LOCAL_MODEL = 'Xenova/bge-small-en-v1.5'
const BGE_QUERY_PREFIX = 'Represent this sentence for searching relevant passages: '
const BATCH = 16

type Extractor = (texts: string[], opts: { pooling: 'cls'; normalize: boolean }) => Promise<{ tolist(): unknown }>
let extractor: Promise<Extractor> | null = null

async function loadExtractor(): Promise<Extractor> {
  extractor ??= loadTransformers().then(
    ({ pipeline }) => pipeline('feature-extraction', LOCAL_MODEL, { dtype: 'fp32' }) as unknown as Promise<Extractor>,
  )
  return extractor
}

async function embedLocal(texts: string[]): Promise<number[][]> {
  const fe = await loadExtractor()
  const out: number[][] = []
  for (let i = 0; i < texts.length; i += BATCH) {
    const res = await fe(texts.slice(i, i + BATCH), { pooling: 'cls', normalize: true })
    out.push(...(res.tolist() as number[][]))
  }
  return out
}

export const localProvider: EmbeddingProvider = {
  id: `local:${LOCAL_MODEL}`,
  dims: 384,
  async embedDocuments(texts) {
    // Local, but keep the same guard every provider gets.
    texts.forEach(assertClean)
    return embedLocal(texts)
  },
  async embedQuery(text) {
    assertClean(text)
    const [v] = await embedLocal([BGE_QUERY_PREFIX + text])
    return v
  },
}

/**
 * Provider from EMBEDDING_PROVIDER: `local` (default, on-device) or `voyage` (needs VOYAGE_API_KEY
 * in env or ~/.claude-secrets). Switching providers means re-running ingest; vectors are tagged by
 * provider id and never mixed in a query.
 */
export function getEmbeddingProvider(name = process.env.EMBEDDING_PROVIDER ?? 'local'): EmbeddingProvider {
  if (name === 'local') return localProvider
  if (name === 'voyage') return createVoyageProvider()
  throw new Error(`Unknown embedding provider "${name}". Use local or voyage.`)
}
