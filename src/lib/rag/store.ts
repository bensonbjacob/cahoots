import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { assertClean } from '@/lib/redact'
import { systemTimeZone } from '@/lib/stats'
import { rerank, type PairScorer } from './rerank'
import type { EmbeddingProvider } from '@/lib/embed'
import type { Chunk } from './chunk'
import { localDayEnd, localDayStart } from '../dates/range'

export type SourceKind = 'session' | 'commit' | 'note'

export interface SourceInput {
  kind: SourceKind
  project: string
  externalId: string
  title?: string | null
  startedAt?: string | null
  endedAt?: string | null
  metadata?: Record<string, unknown>
}

export interface SaveResult {
  sourceId: string
  chunks: number
  /** Content hash unchanged: nothing was embedded or rewritten. */
  skipped: boolean
}

/** Which step failed, so ingest can count failures without printing messages that might quote content. */
export class SaveError extends Error {
  constructor(
    readonly stage: 'embed' | 'db',
    message: string,
  ) {
    super(`${stage}: ${message}`)
    this.name = 'SaveError'
  }
}

/** Failure buckets for ingest summaries. assertClean errors map to their category names only. */
export function failureCategories(err: unknown): string[] {
  const msg = err instanceof Error ? err.message : String(err)
  const unclean = msg.match(/assertClean: unredacted content found \(([^)]*)\)/)
  if (unclean) return unclean[1].split(',').map((c) => `unredacted:${c.trim()}`)
  if (err instanceof SaveError) return [err.stage]
  return ['other']
}

/**
 * sha256 over the embedding model and each chunk's ordinal, timestamp and content. Timestamps
 * are included so a date fix (e.g. note dates moving to local noon) still rewrites the chunks.
 */
export function contentHash(chunks: Chunk[], modelId: string): string {
  return createHash('sha256')
    .update(JSON.stringify([modelId, chunks.map((c) => [c.ordinal, c.occurredAt, c.content])]))
    .digest('hex')
}

/** Every privacy check saveSource runs before touching the DB or the embedder. */
export function assertSourceClean(source: SourceInput, chunks: Chunk[]) {
  assertClean(source.project)
  assertClean(source.externalId)
  if (source.title) assertClean(source.title)
  assertClean(JSON.stringify(source.metadata ?? {}))
  for (const c of chunks) assertClean(c.content)
}

function sourceRow(s: SourceInput) {
  return {
    kind: s.kind,
    project: s.project,
    external_id: s.externalId,
    title: s.title ?? null,
    started_at: s.startedAt ?? null,
    ended_at: s.endedAt ?? null,
    metadata: s.metadata ?? {},
  }
}

async function embedChecked(embedder: EmbeddingProvider, texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return []
  let vectors: number[][]
  try {
    vectors = await embedder.embedDocuments(texts)
  } catch (e) {
    throw new SaveError('embed', e instanceof Error ? e.message : String(e))
  }
  if (vectors.length !== texts.length) {
    throw new SaveError('embed', `${texts.length} chunks but ${vectors.length} vectors`)
  }
  if (vectors.some((v) => v.length !== embedder.dims)) {
    throw new SaveError('embed', `vector dims differ from ${embedder.id} dims ${embedder.dims}`)
  }
  return vectors
}

function chunkRows(chunks: Chunk[], vectors: number[][], modelId: string) {
  return chunks.map((c, i) => ({
    ordinal: c.ordinal,
    content: c.content,
    occurred_at: c.occurredAt || null,
    // A string, not a JSON array, so Postgres parses it with vector_in.
    embedding: JSON.stringify(vectors[i]),
    embedding_model: modelId,
    redaction_counts: c.redactionCounts,
  }))
}

/** A stored source row as ingest last wrote it: enough to tell whether saving again changes anything. */
export interface SourceState {
  id: string
  kind: SourceKind
  externalId: string
  contentHash: string | null
  title: string | null
  startedAt: string | null
  endedAt: string | null
  metadata: unknown
}

/**
 * Every stored source of one project and these kinds, by external id, paged. One query per page
 * replaces a write per session on runs where nothing changed (perf review finding 3).
 */
export async function loadSourceStates(
  db: SupabaseClient,
  project: string,
  kinds: SourceKind[],
  opts: { pageSize?: number } = {},
): Promise<Map<string, SourceState>> {
  const pageSize = opts.pageSize ?? 1000
  const out = new Map<string, SourceState>()
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from('sources')
      .select('id, kind, external_id, content_hash, title, started_at, ended_at, metadata')
      .eq('project', project)
      .in('kind', kinds)
      .order('id')
      .range(from, from + pageSize - 1)
    if (error) throw new SaveError('db', `list sources: ${error.message}`)
    const rows = data as Record<string, unknown>[]
    for (const r of rows) {
      out.set(r.external_id as string, {
        id: r.id as string,
        kind: r.kind as SourceKind,
        externalId: r.external_id as string,
        contentHash: (r.content_hash as string | null) ?? null,
        title: (r.title as string | null) ?? null,
        startedAt: (r.started_at as string | null) ?? null,
        endedAt: (r.ended_at as string | null) ?? null,
        metadata: r.metadata ?? {},
      })
    }
    if (rows.length < pageSize) break
  }
  return out
}

/** JSON with object keys sorted: jsonb comes back with its own key order. */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v ?? null)
}

/** Same instant, whatever the format: Postgres returns timestamptz in its own. */
function sameTime(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return !a && !b
  const [x, y] = [Date.parse(a), Date.parse(b)]
  return Number.isNaN(x) || Number.isNaN(y) ? a === b : x === y
}

function unchanged(known: SourceState, source: SourceInput, hash: string): boolean {
  return (
    known.kind === source.kind &&
    known.externalId === source.externalId &&
    known.contentHash === hash &&
    known.title === (source.title ?? null) &&
    sameTime(known.startedAt, source.startedAt) &&
    sameTime(known.endedAt, source.endedAt) &&
    stableJson(known.metadata) === stableJson(source.metadata ?? {})
  )
}

/** A stored vector as PostgREST returns it (text '[...]') or as an array; null if unusable. */
function parseVector(v: unknown, dims: number): number[] | null {
  let arr: unknown = v
  if (typeof v === 'string') {
    try {
      arr = JSON.parse(v)
    } catch {
      return null
    }
  }
  if (!Array.isArray(arr) || arr.length !== dims || !arr.every((x) => typeof x === 'number' && Number.isFinite(x))) return null
  return arr as number[]
}

/**
 * The source's stored vectors by chunk text, for this embedder only. A growing session keeps most
 * of its windows byte-identical, so only new text is embedded (perf review finding 2). Any read
 * problem just means nothing is reused.
 */
async function storedVectors(db: SupabaseClient, sourceId: string, embedder: EmbeddingProvider): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>()
  const { data, error } = await db.from('chunks').select('content, embedding, embedding_model').eq('source_id', sourceId)
  if (error || !Array.isArray(data)) return out
  for (const r of data as { content: string; embedding: unknown; embedding_model: string }[]) {
    if (r.embedding_model !== embedder.id || out.has(r.content)) continue
    const v = parseVector(r.embedding, embedder.dims)
    if (v) out.set(r.content, v)
  }
  return out
}

/**
 * Upsert a source and replace its chunks. Everything is assertClean-checked first; vectors are
 * computed and validated before any chunk is touched, and the delete + insert + hash update run in
 * one transaction (replace_chunks), so a failure leaves the previous chunks intact.
 *
 * `known` is the stored row from loadSourceStates: when it already matches, nothing is written.
 * Chunks whose text is already stored for this embedder keep their stored vectors.
 */
export async function saveSource(
  db: SupabaseClient,
  embedder: EmbeddingProvider,
  source: SourceInput,
  chunks: Chunk[],
  known?: SourceState,
): Promise<SaveResult> {
  assertSourceClean(source, chunks)
  const hash = contentHash(chunks, embedder.id)
  if (known && unchanged(known, source, hash)) return { sourceId: known.id, chunks: 0, skipped: true }

  const { data, error } = await db
    .from('sources')
    .upsert(sourceRow(source), { onConflict: 'kind,external_id' })
    .select('id, content_hash')
    .single()
  if (error) throw new SaveError('db', `upsert source: ${error.message}`)
  const sourceId = data.id as string
  if (data.content_hash === hash) return { sourceId, chunks: 0, skipped: true }

  const reuse = await storedVectors(db, sourceId, embedder)
  const fresh = [...new Set(chunks.map((c) => c.content).filter((t) => !reuse.has(t)))]
  const embedded = await embedChecked(embedder, fresh)
  fresh.forEach((t, i) => reuse.set(t, embedded[i]))
  const vectors = chunks.map((c) => reuse.get(c.content)!)
  const rpc = await db.rpc('replace_chunks', {
    p_source_id: sourceId,
    p_rows: chunkRows(chunks, vectors, embedder.id),
    p_content_hash: hash,
  })
  if (rpc.error) throw new SaveError('db', `replace_chunks: ${rpc.error.message}`)
  return { sourceId, chunks: chunks.length, skipped: false }
}

export interface BulkResult {
  saved: number
  skipped: number
  chunks: number
  failed: number
  failures: Record<string, number>
  /** External ids that should survive pruning: everything except sources that failed assertClean. */
  seen: string[]
}

/**
 * Bulk saveSource for many small sources (commits): one upsert for all sources, one
 * embedDocuments call per batch of ~batchSize chunks, and one replace_chunks_bulk per batch.
 * Failures are counted per source and never stop the other batches.
 */
export async function saveSources(
  db: SupabaseClient,
  embedder: EmbeddingProvider,
  items: { source: SourceInput; chunks: Chunk[] }[],
  opts: { batchSize?: number; upsertSize?: number } = {},
): Promise<BulkResult> {
  const batchSize = opts.batchSize ?? 256
  const upsertSize = opts.upsertSize ?? 500
  const res: BulkResult = { saved: 0, skipped: 0, chunks: 0, failed: 0, failures: {}, seen: [] }
  const fail = (err: unknown, n = 1) => {
    res.failed += n
    for (const c of failureCategories(err)) res.failures[c] = (res.failures[c] ?? 0) + n
  }

  // Later duplicates win; Postgres rejects an upsert that touches the same row twice.
  const clean = new Map<string, { source: SourceInput; chunks: Chunk[]; hash: string }>()
  for (const it of items) {
    try {
      assertSourceClean(it.source, it.chunks)
      clean.set(`${it.source.kind}\u0000${it.source.externalId}`, { ...it, hash: contentHash(it.chunks, embedder.id) })
    } catch (e) {
      fail(e)
    }
  }

  const pending: { sourceId: string; chunks: Chunk[]; hash: string }[] = []
  const list = [...clean.values()]
  for (let i = 0; i < list.length; i += upsertSize) {
    const slice = list.slice(i, i + upsertSize)
    res.seen.push(...slice.map((s) => s.source.externalId))
    const { data, error } = await db
      .from('sources')
      .upsert(
        slice.map((s) => sourceRow(s.source)),
        { onConflict: 'kind,external_id' },
      )
      .select('id, kind, external_id, content_hash')
    if (error) {
      fail(new SaveError('db', `upsert sources: ${error.message}`), slice.length)
      continue
    }
    const byKey = new Map((data as { id: string; kind: string; external_id: string; content_hash: string | null }[]).map((r) => [`${r.kind}\u0000${r.external_id}`, r]))
    for (const s of slice) {
      const row = byKey.get(`${s.source.kind}\u0000${s.source.externalId}`)!
      if (row.content_hash === s.hash) res.skipped++
      else pending.push({ sourceId: row.id, chunks: s.chunks, hash: s.hash })
    }
  }

  let batch: typeof pending = []
  let batchChunks = 0
  const flush = async () => {
    if (batch.length === 0) return
    const current = batch
    batch = []
    batchChunks = 0
    try {
      const vectors = await embedChecked(embedder, current.flatMap((p) => p.chunks.map((c) => c.content)))
      let at = 0
      const rows = current.map((p) => {
        const chunks = chunkRows(p.chunks, vectors.slice(at, (at += p.chunks.length)), embedder.id)
        return { source_id: p.sourceId, content_hash: p.hash, chunks }
      })
      const rpc = await db.rpc('replace_chunks_bulk', { p_rows: rows })
      if (rpc.error) throw new SaveError('db', `replace_chunks_bulk: ${rpc.error.message}`)
      res.saved += current.length
      res.chunks += vectors.length
    } catch (e) {
      fail(e, current.length)
    }
  }
  for (const p of pending) {
    if (batchChunks > 0 && batchChunks + p.chunks.length > batchSize) await flush()
    batch.push(p)
    batchChunks += p.chunks.length
  }
  await flush()
  return res
}

/**
 * Delete a project's sources of the given kinds whose external_id was not seen this run (deleted
 * sessions, rewritten history, renamed notes). Chunks go with them via on delete cascade.
 */
export async function pruneStaleSources(
  db: SupabaseClient,
  project: string,
  kinds: SourceKind[],
  seen: Set<string>,
  opts: { pageSize?: number } = {},
): Promise<number> {
  if (kinds.length === 0) return 0
  const pageSize = opts.pageSize ?? 1000
  const stale: string[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from('sources')
      .select('id, external_id')
      .eq('project', project)
      .in('kind', kinds)
      .order('id')
      .range(from, from + pageSize - 1)
    if (error) throw new SaveError('db', `list sources: ${error.message}`)
    const rows = data as { id: string; external_id: string }[]
    for (const r of rows) if (!seen.has(r.external_id)) stale.push(r.id)
    if (rows.length < pageSize) break
  }
  for (let i = 0; i < stale.length; i += 200) {
    const del = await db.from('sources').delete().in('id', stale.slice(i, i + 200))
    if (del.error) throw new SaveError('db', `delete stale sources: ${del.error.message}`)
  }
  return stale.length
}

/** Delete every stored source of a project (chunks go with them via on delete cascade). Returns how many. */
export async function deleteProjectSources(db: SupabaseClient, project: string): Promise<number> {
  const found = await db.from('sources').select('id').eq('project', project)
  if (found.error) throw new SaveError('db', `list project sources: ${found.error.message}`)
  const n = found.data?.length ?? 0
  if (n === 0) return 0
  const del = await db.from('sources').delete().eq('project', project)
  if (del.error) throw new SaveError('db', `delete project sources: ${del.error.message}`)
  return n
}

function offsetMinutes(at: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')!.value
  const m = name.match(/GMT([+-])(\d{2}):(\d{2})/)
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0
}

/**
 * `YYYY-MM-DD` as noon local time with that date's UTC offset, e.g. 2026-07-01T12:00:00-04:00.
 * A bare date would be stored as UTC midnight and show up a day early west of UTC.
 */
export function localNoon(date: string, timeZone = systemTimeZone()): string {
  const [y, mo, d] = date.split('-').map(Number)
  const utcNoon = Date.UTC(y, mo - 1, d, 12)
  // Two passes: the offset at UTC noon can differ from the one at local noon on DST days.
  const off = offsetMinutes(new Date(utcNoon - offsetMinutes(new Date(utcNoon), timeZone) * 60_000), timeZone)
  const abs = Math.abs(off)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${date}T12:00:00${off < 0 ? '-' : '+'}${hh}:${mm}`
}

/** Calendar date (YYYY-MM-DD) of a timestamp; dates without a time (vault notes) default to the computer's zone. */
export function localDate(iso: string | null, timeZone = systemTimeZone()): string {
  return iso ? new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(iso)) : ''
}

/**
 * Vault-relative note id. Filenames are free text, so if one would fail assertClean the id
 * becomes a short hash of the filename instead.
 */
export function noteExternalId(project: string, fileName: string): string {
  const id = `${project}/Session Notes/${fileName}`
  try {
    assertClean(id)
    return id
  } catch {
    return `${project}/note-${createHash('sha1').update(fileName).digest('hex').slice(0, 12)}`
  }
}

/**
 * RPC params for an optional --since/--until range (YYYY-MM-DD). since is local midnight, inclusive;
 * until is sent as the next local midnight, exclusive, so its whole day counts. Empty when unbounded.
 */
export function rangeParams(since?: string, until?: string, timeZone?: string): { since_ts?: string; until_ts?: string } {
  const out: { since_ts?: string; until_ts?: string } = {}
  if (since) out.since_ts = new Date(localDayStart(since, timeZone)).toISOString()
  if (until) out.until_ts = new Date(localDayEnd(until, timeZone)).toISOString()
  return out
}

export interface Match {
  id: string
  source_id: string
  content: string
  occurred_at: string | null
  source_kind: SourceKind
  external_id: string
  project: string
  similarity: number
  /** Reciprocal-rank-fusion score (hybrid mode only). */
  score?: number
}

/**
 * Hybrid (vector + full-text, RRF-fused) or pure vector search, then keep at most `perSource`
 * chunks from any one session/commit for variety.
 */
export async function searchChunks(
  db: SupabaseClient,
  embedder: EmbeddingProvider,
  query: string,
  opts: {
    project?: string
    /** YYYY-MM-DD: only chunks dated on or after this day (chunks without a date are left out). */
    since?: string
    /** YYYY-MM-DD: only chunks dated up to and including this day. */
    until?: string
    limit?: number
    perSource?: number
    mode?: 'hybrid' | 'vector'
    /** Hybrid only: scales the keyword term of the fusion score (default 1 = equal weight). */
    keywordWeight?: number
    /** Post-filter (e.g. time of day); widens the candidate pool so enough survive. */
    where?: (m: Match) => boolean
    /** Re-sort the top N candidates with the local cross-encoder before per-source dedupe. */
    rerankPool?: number
    /** Injected for tests; defaults to the cross-encoder. */
    scorer?: PairScorer
  } = {},
): Promise<Match[]> {
  const limit = opts.limit ?? 8
  const perSource = opts.perSource ?? 2
  const embedding = await embedder.embedQuery(query)
  const common = {
    query_embedding: JSON.stringify(embedding),
    model: embedder.id,
    match_count: Math.max(limit * (opts.where ? 25 : 4), opts.rerankPool ?? 0),
    filter_project: opts.project ?? null,
    ...rangeParams(opts.since, opts.until),
  }
  // Vector by default: on both known-item eval sets (2026-10-13, bge-small, 29.9k chunks) equal-weight
  // RRF hybrid scored lower (hit@8 0.71 vs 0.93 and 0.79 vs 0.86; MRR 0.52 vs 0.65 and 0.51 vs 0.70).
  const fn = (opts.mode ?? 'vector') === 'hybrid' ? 'match_chunks_hybrid' : 'match_chunks'
  const { data, error } = await db.rpc(fn, fn === 'match_chunks_hybrid' ? { ...common, query_text: query, keyword_weight: opts.keywordWeight ?? 1 } : common)
  if (error) throw new Error(`${fn}: ${error.message}`)
  let candidates = (data as Match[]).filter((m) => !opts.where || opts.where(m))
  if (opts.rerankPool) {
    const pool = await rerank(query, candidates.slice(0, opts.rerankPool), { scorer: opts.scorer })
    candidates = [...pool, ...candidates.slice(opts.rerankPool)]
  }
  const seen = new Map<string, number>()
  const out: Match[] = []
  for (const m of candidates) {
    const n = seen.get(m.source_id) ?? 0
    if (n >= perSource) continue
    seen.set(m.source_id, n + 1)
    out.push(m)
    if (out.length >= limit) break
  }
  return out
}
