-- Optional time range for retrieval, so cards written after a ranged setup (e.g. "last 30 days")
-- only cite excerpts from that range even when older chunks are still in the database.
--
-- since_ts is inclusive, until_ts is EXCLUSIVE (the caller passes the day after an inclusive
-- --until). Both default to null = no bound, which behaves exactly as before.
-- Chunks with a null occurred_at have no date to compare, so they are left out whenever either
-- bound is given (the comparisons are null) and kept when neither is.
--
-- The range is applied inside semantic_chunk_ids (and the keyword leg), not after the top-N cut,
-- so a narrow range still returns a full result set. The HNSW scan keeps using its iterative
-- scan to fill the limit after the filter.

drop function if exists public.match_chunks_hybrid(text, extensions.vector, text, int, text, int, float);
drop function if exists public.match_chunks(extensions.vector, text, int, text);
drop function if exists public.semantic_chunk_ids(extensions.vector, text, int, text);

create or replace function public.semantic_chunk_ids(
  query_embedding extensions.vector,
  model text,
  match_limit int,
  filter_project text default null,
  since_ts timestamptz default null,
  until_ts timestamptz default null
)
returns uuid[]
language plpgsql stable
set search_path = public, extensions
as $$
declare
  ids uuid[];
begin
  if model = 'local:Xenova/bge-small-en-v1.5' then
    perform set_config('hnsw.ef_search', least(greatest(match_limit, 40), 1000)::text, true);
    begin
      perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
    exception when others then
      null;
    end;
    execute $q$
      select array_agg(x.id order by x.dist, x.id)
      from (
        select c.id, c.embedding::extensions.vector(384) <=> $1::extensions.vector(384) as dist
        from public.chunks c
        join public.sources s on s.id = c.source_id
        where c.embedding_model = 'local:Xenova/bge-small-en-v1.5'
          and c.embedding is not null
          and ($3::text is null or s.project = $3)
          and ($4::timestamptz is null or c.occurred_at >= $4)
          and ($5::timestamptz is null or c.occurred_at < $5)
        order by c.embedding::extensions.vector(384) <=> $1::extensions.vector(384)
        limit $2
      ) x
    $q$ into ids using query_embedding, match_limit, filter_project, since_ts, until_ts;
  else
    select array_agg(x.id order by x.dist, x.id) into ids
    from (
      select c.id, c.embedding <=> query_embedding as dist
      from public.chunks c
      join public.sources s on s.id = c.source_id
      where c.embedding_model = model
        and c.embedding is not null
        and (filter_project is null or s.project = filter_project)
        and (since_ts is null or c.occurred_at >= since_ts)
        and (until_ts is null or c.occurred_at < until_ts)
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
  filter_project text default null,
  since_ts timestamptz default null,
  until_ts timestamptz default null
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
  from unnest(public.semantic_chunk_ids(query_embedding, model, match_count, filter_project, since_ts, until_ts))
       with ordinality as u(id, rank)
  join public.chunks c on c.id = u.id
  join public.sources s on s.id = c.source_id
  order by u.rank;
$$;

create or replace function public.match_chunks_hybrid(
  query_text text,
  query_embedding extensions.vector,
  model text,
  match_count int default 8,
  filter_project text default null,
  rrf_k int default 60,
  keyword_weight float default 1.0,
  since_ts timestamptz default null,
  until_ts timestamptz default null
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
    select nullif(replace(plainto_tsquery('english', query_text)::text, '&', '|'), '')::tsquery as tsq
  ),
  semantic as (
    select u.id, u.rank
    from unnest(public.semantic_chunk_ids(query_embedding, model, match_count * 5, filter_project, since_ts, until_ts))
         with ordinality as u(id, rank)
  ),
  keyword as (
    select c.id, row_number() over (order by ts_rank_cd(c.fts, q.tsq) desc, c.id) as rank
    from public.chunks c
    join public.sources s on s.id = c.source_id, q
    where q.tsq is not null and c.fts @@ q.tsq
      and c.embedding_model = model and c.embedding is not null
      and (filter_project is null or s.project = filter_project)
      and (since_ts is null or c.occurred_at >= since_ts)
      and (until_ts is null or c.occurred_at < until_ts)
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

revoke execute on function public.semantic_chunk_ids(extensions.vector, text, int, text, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.semantic_chunk_ids(extensions.vector, text, int, text, timestamptz, timestamptz) to service_role;
revoke execute on function public.match_chunks(extensions.vector, text, int, text, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.match_chunks(extensions.vector, text, int, text, timestamptz, timestamptz) to service_role;
revoke execute on function public.match_chunks_hybrid(text, extensions.vector, text, int, text, int, float, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.match_chunks_hybrid(text, extensions.vector, text, int, text, int, float, timestamptz, timestamptz) to service_role;
