-- Weighted RRF: equal-weight fusion lost to pure vector on both eval sets (2026-10-14), because
-- keyword hits crowd out semantic ones on paraphrased queries. keyword_weight scales the keyword
-- term (1.0 = previous behaviour, 0 = pure vector order with keyword-only rows appended).
drop function if exists public.match_chunks_hybrid(text, extensions.vector, text, int, text, int);

create or replace function public.match_chunks_hybrid(
  query_text text,
  query_embedding extensions.vector,
  model text,
  match_count int default 8,
  filter_project text default null,
  rrf_k int default 60,
  keyword_weight float default 1.0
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
  semantic as (
    select u.id, u.rank
    from unnest(public.semantic_chunk_ids(query_embedding, model, match_count * 5, filter_project))
         with ordinality as u(id, rank)
  ),
  keyword as (
    select c.id, row_number() over (order by ts_rank_cd(c.fts, q.tsq) desc, c.id) as rank
    from public.chunks c
    join public.sources s on s.id = c.source_id, q
    where q.tsq is not null and c.fts @@ q.tsq
      and c.embedding_model = model and c.embedding is not null
      and (filter_project is null or s.project = filter_project)
    order by ts_rank_cd(c.fts, q.tsq) desc, c.id
    limit match_count * 5
  ),
  fused as (
    select coalesce(s.id, k.id) as id,
           coalesce(1.0 / (rrf_k + s.rank), 0) + keyword_weight * coalesce(1.0 / (rrf_k + k.rank), 0) as score
    from semantic s full outer join keyword k on s.id = k.id
  )
  select c.id, c.source_id, c.content, c.occurred_at, s.kind, s.external_id, s.project,
         1 - (c.embedding <=> query_embedding) as similarity, f.score
  from fused f
  join public.chunks c on c.id = f.id
  join public.sources s on s.id = c.source_id
  order by f.score desc, c.id
  limit match_count;
$$;

revoke execute on function public.match_chunks_hybrid(text, extensions.vector, text, int, text, int, float)
  from public, anon, authenticated;
grant execute on function public.match_chunks_hybrid(text, extensions.vector, text, int, text, int, float) to service_role;
