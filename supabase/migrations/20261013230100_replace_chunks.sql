-- Atomic chunk replacement. Callers embed first, then hand over finished rows; the delete,
-- insert and content_hash update commit together (PostgREST runs each rpc in one transaction),
-- so a failed write never leaves a source with no chunks.
--
-- p_rows: [{ ordinal, content, occurred_at, embedding (text '[...]'), embedding_model, redaction_counts }]
create or replace function public.replace_chunks(
  p_source_id uuid,
  p_rows jsonb,
  p_content_hash text default null
)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n int;
begin
  delete from public.chunks where source_id = p_source_id;

  insert into public.chunks (source_id, ordinal, content, occurred_at, embedding, embedding_model, redaction_counts)
  select p_source_id,
         (r ->> 'ordinal')::int,
         r ->> 'content',
         (r ->> 'occurred_at')::timestamptz,
         (r ->> 'embedding')::extensions.vector,
         r ->> 'embedding_model',
         coalesce(r -> 'redaction_counts', '{}'::jsonb)
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r;
  get diagnostics n = row_count;

  update public.sources set content_hash = p_content_hash where id = p_source_id;
  return n;
end;
$$;

-- Many small sources (commits) in one round trip and one transaction.
-- p_rows: [{ source_id, content_hash, chunks: [...as above] }]
create or replace function public.replace_chunks_bulk(p_rows jsonb)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  n int := 0;
begin
  for item in select jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    n := n + public.replace_chunks((item ->> 'source_id')::uuid, item -> 'chunks', item ->> 'content_hash');
  end loop;
  return n;
end;
$$;

-- Functions are executable by PUBLIC by default; only the service role (ingest) may write.
revoke execute on function public.replace_chunks(uuid, jsonb, text) from public, anon, authenticated;
revoke execute on function public.replace_chunks_bulk(jsonb) from public, anon, authenticated;
grant execute on function public.replace_chunks(uuid, jsonb, text) to service_role;
grant execute on function public.replace_chunks_bulk(jsonb) to service_role;
