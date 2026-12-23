import { assertClean } from '@/lib/redact'
import { readSecret } from '@/lib/secrets'
import type { EmbeddingProvider } from './index'

// https://docs.voyageai.com/reference/embeddings-api (checked 2026-10-13):
// POST /v1/embeddings { input: string[], model, input_type: 'query'|'document', output_dimension }
// → { data: [{ embedding, index }] }. Up to 1,000 texts and 320K tokens per request for voyage-4.
const ENDPOINT = 'https://api.voyageai.com/v1/embeddings'
const BATCH = 128
const MAX_ATTEMPTS = 4
const BASE_DELAY_MS = 1000
const MAX_RETRY_AFTER_MS = 60_000
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function retryDelay(res: Response | null, attempt: number): number {
  const ra = Number(res?.headers.get('retry-after'))
  if (res && res.headers.get('retry-after') !== null && Number.isFinite(ra) && ra >= 0) {
    return Math.min(ra * 1000, MAX_RETRY_AFTER_MS)
  }
  const base = BASE_DELAY_MS * 2 ** (attempt - 1)
  return Math.min(base * (0.5 + Math.random()), MAX_RETRY_AFTER_MS)
}

interface VoyageResponse {
  data: { embedding: number[]; index: number }[]
}

export function createVoyageProvider(opts: {
  apiKey?: string
  model?: string
  dims?: 256 | 512 | 1024 | 2048
  fetchImpl?: typeof fetch
  timeoutMs?: number
  sleep?: (ms: number) => Promise<void>
} = {}): EmbeddingProvider {
  const model = opts.model ?? 'voyage-4'
  const dims = opts.dims ?? 1024
  const doFetch = opts.fetchImpl ?? fetch
  const timeoutMs = opts.timeoutMs ?? 60_000
  const sleep = opts.sleep ?? defaultSleep

  async function post(apiKey: string, body: string): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let res: Response | null = null
      try {
        res = await doFetch(ENDPOINT, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch {
        // Network or timeout error: retry, and never surface the cause text.
        if (attempt >= MAX_ATTEMPTS) throw new Error('Voyage embeddings failed: network error or timeout')
        await sleep(retryDelay(null, attempt))
        continue
      }
      if (res.ok) return res
      const retryable = res.status === 429 || res.status >= 500
      // Status only: response bodies can echo input.
      if (!retryable || attempt >= MAX_ATTEMPTS) throw new Error(`Voyage embeddings failed: HTTP ${res.status}`)
      await sleep(retryDelay(res, attempt))
    }
  }

  async function call(texts: string[], inputType: 'query' | 'document'): Promise<number[][]> {
    const apiKey = opts.apiKey ?? readSecret(['VOYAGE_API_KEY'])
    if (!apiKey) throw new Error('VOYAGE_API_KEY is not set (env or ~/.claude-secrets)')
    // Privacy gate: nothing unredacted leaves the machine.
    texts.forEach(assertClean)
    const out: number[][] = []
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH)
      const res = await post(
        apiKey,
        JSON.stringify({ input: batch, model, input_type: inputType, output_dimension: dims }),
      )
      const json = (await res.json()) as VoyageResponse
      const sorted = [...json.data].sort((a, b) => a.index - b.index)
      if (sorted.length !== batch.length) throw new Error(`Voyage returned ${sorted.length} vectors for ${batch.length} inputs`)
      out.push(...sorted.map((d) => d.embedding))
    }
    return out
  }

  return {
    id: `voyage:${model}:${dims}`,
    dims,
    embedDocuments: (texts) => call(texts, 'document'),
    embedQuery: async (text) => (await call([text], 'query'))[0],
  }
}
