-- Hybrid retrieval: vector similarity + Postgres full-text, merged with reciprocal rank fusion.
-- Keyword search rescues specific terms (error names, libraries) that a small embedding model blurs.
create or replace function public.match_chunks_hybrid(
  query_text text,
  query_embedding extensions.vector,
  model text,
  match_count int default 8,
  filter_project text default null,
  rrf_k int default 60
)
returns table (
  id uuid,
  source_id uuid,
  content text,
  occurred_at timestamptz,
  source_kind text,
  external_id text,
  project text,
  similarity float,
  score float
)
language sql stable
set search_path = public, extensions
as $$
  with q as (
    -- Any-term match: plainto_tsquery ANDs words, which is too strict for descriptive queries.
    select nullif(replace(plainto_tsquery('english', query_text)::text, '&', '|'), '')::tsquery as tsq
  ),
  candidates as (
    select c.id from public.chunks c
    join public.sources s on s.id = c.source_id
    where c.embedding_model = model and c.embedding is not null
      and (filter_project is null or s.project = filter_project)
  ),
  semantic as (
    select c.id, row_number() over (order by c.embedding <=> query_embedding) as rank
    from public.chunks c join candidates using (id)
    order by c.embedding <=> query_embedding
    limit match_count * 5
  ),
  keyword as (
    select c.id, row_number() over (order by ts_rank_cd(c.fts, q.tsq) desc) as rank
    from public.chunks c join candidates using (id), q
    where q.tsq is not null and c.fts @@ q.tsq
    order by ts_rank_cd(c.fts, q.tsq) desc
    limit match_count * 5
  ),
  fused as (
    select coalesce(s.id, k.id) as id,
           coalesce(1.0 / (rrf_k + s.rank), 0) + coalesce(1.0 / (rrf_k + k.rank), 0) as score
    from semantic s full outer join keyword k on s.id = k.id
  )
  select c.id, c.source_id, c.content, c.occurred_at, s.kind, s.external_id, s.project,
         1 - (c.embedding <=> query_embedding) as similarity, f.score
  from fused f
  join public.chunks c on c.id = f.id
  join public.sources s on s.id = c.source_id
  order by f.score desc
  limit match_count;
$$;

revoke execute on function public.match_chunks_hybrid from anon, authenticated;
