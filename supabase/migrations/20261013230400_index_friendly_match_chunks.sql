-- Route the vector half of retrieval through chunks_embedding_bge_small_hnsw.
--
-- The old functions filtered on `embedding_model = model` (a parameter), which can never prove
-- the partial index predicate, so every query was a sequential scan + sort. semantic_chunk_ids
-- branches on the model and, for the local one, repeats the index predicate and expression
-- literally. The project filter stays a join on sources (no denormalised chunks.project): HNSW
-- filters after the index scan either way, and iterative scans keep pulling candidates until
-- enough rows pass the filter.
--
-- Signatures and result columns of match_chunks / match_chunks_hybrid are unchanged.

-- Nearest chunk ids for one model, nearest first.
create or replace function public.semantic_chunk_ids(
  query_embedding extensions.vector,
  model text,
  match_limit int,
  filter_project text default null
)
returns uuid[]
language plpgsql stable
set search_path = public, extensions
as $$
declare
  ids uuid[];
begin
  if model = 'local:Xenova/bge-small-en-v1.5' then
    -- Transaction-local: ef_search must cover the limit or HNSW returns fewer rows.
    perform set_config('hnsw.ef_search', least(greatest(match_limit, 40), 1000)::text, true);
    begin
      -- pgvector >= 0.8: keep scanning when the project filter rejects candidates.
      perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
    exception when others then
      null; -- older pgvector: no iterative scans, results may be short for small projects
    end;
    -- EXECUTE, not static SQL: plpgsql would cache one generic plan per session, built under
    -- whatever ef_search the first calls set, and reuse it for every limit. Planning is cheap
    -- next to the search. relaxed_order can return slightly out of order, so re-sort.
    execute $q$
      select array_agg(x.id order by x.dist, x.id)
      from (
        select c.id, c.embedding::extensions.vector(384) <=> $1::extensions.vector(384) as dist
        from public.chunks c
        join public.sources s on s.id = c.source_id
        where c.embedding_model = 'local:Xenova/bge-small-en-v1.5'
          and c.embedding is not null
          and ($3::text is null or s.project = $3)
        order by c.embedding::extensions.vector(384) <=> $1::extensions.vector(384)
        limit $2
      ) x
    $q$ into ids using query_embedding, match_limit, filter_project;
  else
    -- Any other model: exact scan (no index until a hosted provider is chosen).
    select array_agg(x.id order by x.dist, x.id) into ids
    from (
      select c.id, c.embedding <=> query_embedding as dist
      from public.chunks c
      join public.sources s on s.id = c.source_id
      where c.embedding_model = model
        and c.embedding is not null
        and (filter_project is null or s.project = filter_project)
      order by c.embedding <=> query_embedding, c.id
      limit match_limit
    ) x;
  end if;
  return coalesce(ids, '{}');
end;
$$;

create or replace function public.match_chunks(
  query_embedding extensions.vector,
  model text,
  match_count int default 8,
  filter_project text default null
)
returns table (
  id uuid,
  source_id uuid,
  content text,
  occurred_at timestamptz,
  source_kind text,
  external_id text,
  project text,
  similarity float
)
language sql stable
set search_path = public, extensions
as $$
  select c.id, c.source_id, c.content, c.occurred_at, s.kind, s.external_id, s.project,
         1 - (c.embedding <=> query_embedding) as similarity
  from unnest(public.semantic_chunk_ids(query_embedding, model, match_count, filter_project))
       with ordinality as u(id, rank)
  join public.chunks c on c.id = u.id
  join public.sources s on s.id = c.source_id
  order by u.rank;
$$;

-- Hybrid: vector + full-text, reciprocal rank fusion. Ties broken by chunk id so equal scores
-- come back in a stable order.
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
           coalesce(1.0 / (rrf_k + s.rank), 0) + coalesce(1.0 / (rrf_k + k.rank), 0) as score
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

-- New helper: same lockdown as the match functions (service role only).
revoke execute on function public.semantic_chunk_ids(extensions.vector, text, int, text)
  from public, anon, authenticated;
grant execute on function public.semantic_chunk_ids(extensions.vector, text, int, text) to service_role;
