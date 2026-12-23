// Re-run the privacy gate over what is already stored, with the private terms loaded now: terms
// added since ingest would otherwise only apply to the next ingest of each source. Counts only.
import type { SupabaseClient } from '@supabase/supabase-js'
import { assertClean, redact } from '@/lib/redact'
import { SaveError } from './store'
import type { EmbeddingProvider } from '@/lib/embed'

export interface ReindexResult {
  /** False for a dry run: the counts are what an apply run would do, and nothing was written. */
  applied: boolean
  sources: number
  sourcesRetitled: number
  /** Sources whose project, external id or metadata fails the gate (those cannot be rewritten in place). */
  sourcesDeleted: number
  chunks: number
  chunksRewritten: number
  chunksDeleted: number
}

const passes = (text: string) => {
  try {
    assertClean(text)
    return true
  } catch {
    return false
  }
}

async function deleteIn(db: SupabaseClient, table: 'sources' | 'chunks', ids: string[]) {
  for (let i = 0; i < ids.length; i += 200) {
    const del = await db.from(table).delete().in('id', ids.slice(i, i + 200))
    if (del.error) throw new SaveError('db', `delete ${table}: ${del.error.message}`)
  }
}

/**
 * Pages by id (keyset, so deleting rows mid-run skips nothing). Sources go first, so the chunks of a
 * deleted source are gone before the chunk pass. Changed chunks are embedded again. A source with a changed or
 * deleted chunk loses its content hash so the next ingest rebuilds it. A dry run (the default) only
 * counts. If embedding changed chunks fails, it throws and stops without deleting anything.
 */
export async function reindex(
  db: SupabaseClient,
  embedder: EmbeddingProvider,
  opts: { pageSize?: number; apply?: boolean } = {},
): Promise<ReindexResult> {
  const apply = opts.apply ?? false
  const pageSize = opts.pageSize ?? 500
  const res: ReindexResult = { applied: apply, sources: 0, sourcesRetitled: 0, sourcesDeleted: 0, chunks: 0, chunksRewritten: 0, chunksDeleted: 0 }

  for (let last: string | null = null; ; ) {
    const q = db.from('sources').select('id, project, external_id, title, metadata').order('id')
    const { data, error } = await (last ? q.gt('id', last) : q).limit(pageSize)
    if (error) throw new SaveError('db', `list sources: ${error.message}`)
    const rows = data as { id: string; project: string; external_id: string; title: string | null; metadata: unknown }[]
    const doomed: string[] = []
    const retitled: { id: string; title: string }[] = []
    for (const r of rows) {
      res.sources++
      if (!passes(r.project) || !passes(r.external_id) || !passes(JSON.stringify(r.metadata ?? {}))) {
        doomed.push(r.id)
        continue
      }
      if (!r.title) continue
      const title = redact(r.title).text
      if (title === r.title) continue
      if (!passes(title)) {
        doomed.push(r.id)
        continue
      }
      retitled.push({ id: r.id, title })
      res.sourcesRetitled++
    }
    if (apply && retitled.length > 0) {
      const up = await db.rpc('update_source_titles_bulk', { p_rows: retitled })
      if (up.error) throw new SaveError('db', `update source titles: ${up.error.message}`)
    }
    if (apply) await deleteIn(db, 'sources', doomed)
    res.sourcesDeleted += doomed.length
    if (rows.length < pageSize) break
    last = rows[rows.length - 1].id
  }

  for (let last: string | null = null; ; ) {
    const q = db.from('chunks').select('id, source_id, content').order('id')
    const { data, error } = await (last ? q.gt('id', last) : q).limit(pageSize)
    if (error) throw new SaveError('db', `list chunks: ${error.message}`)
    const rows = data as { id: string; source_id: string; content: string }[]
    const changed: { id: string; source_id: string; content: string }[] = []
    const doomed: string[] = []
    const touched = new Set<string>()
    for (const r of rows) {
      res.chunks++
      const content = redact(r.content).text
      if (content === r.content) continue
      touched.add(r.source_id)
      if (passes(content)) changed.push({ ...r, content })
      else doomed.push(r.id)
    }
    if (changed.length > 0) {
      if (apply) {
        let vectors: number[][]
        try {
          vectors = await embedder.embedDocuments(changed.map((c) => c.content))
        } catch (e) {
          throw new SaveError('embed', e instanceof Error ? e.message : String(e))
        }
        if (vectors.length !== changed.length || vectors.some((v) => v.length !== embedder.dims)) {
          throw new SaveError('embed', `vectors do not match ${changed.length} chunks of ${embedder.id} dims ${embedder.dims}`)
        }
        const rowsOut = changed.map((c, i) => ({ id: c.id, content: c.content, embedding: JSON.stringify(vectors[i]), embedding_model: embedder.id }))
        const up = await db.rpc('update_chunks_bulk', { p_rows: rowsOut })
        if (up.error) throw new SaveError('db', `update chunks: ${up.error.message}`)
      }
      res.chunksRewritten += changed.length
    }
    if (apply) await deleteIn(db, 'chunks', doomed)
    res.chunksDeleted += doomed.length
    if (apply && touched.size > 0) {
      const up = await db.from('sources').update({ content_hash: null }).in('id', [...touched])
      if (up.error) throw new SaveError('db', `clear content hash: ${up.error.message}`)
    }
    if (rows.length < pageSize) break
    last = rows[rows.length - 1].id
  }
  return res
}
