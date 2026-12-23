-- Reindex writes: one round trip and one transaction per page instead of one update per row.
-- An id that is not in the table raises, which rolls the whole call back, so nothing is half applied
-- and nothing is ever inserted.
--
-- p_rows: [{ id, content, embedding (text '[...]'), embedding_model }]
create or replace function public.update_chunks_bulk(p_rows jsonb)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  want int;
  n int;
begin
  select count(*) into want from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb));

  update public.chunks c
  set content = r.content,
      embedding = r.embedding,
      embedding_model = r.embedding_model
  from (
    select (e ->> 'id')::uuid as id,
           e ->> 'content' as content,
           (e ->> 'embedding')::extensions.vector as embedding,
           e ->> 'embedding_model' as embedding_model
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as e
  ) r
  where c.id = r.id;
  get diagnostics n = row_count;

  if n <> want then
    raise exception 'update_chunks_bulk: % of % chunk ids exist', n, want;
  end if;
  return n;
end;
$$;

-- p_rows: [{ id, title }]
create or replace function public.update_source_titles_bulk(p_rows jsonb)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  want int;
  n int;
begin
  select count(*) into want from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb));

  update public.sources s
  set title = r.title
  from (
    select (e ->> 'id')::uuid as id, e ->> 'title' as title
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as e
  ) r
  where s.id = r.id;
  get diagnostics n = row_count;

  if n <> want then
    raise exception 'update_source_titles_bulk: % of % source ids exist', n, want;
  end if;
  return n;
end;
$$;

revoke execute on function public.update_chunks_bulk(jsonb) from public, anon, authenticated;
revoke execute on function public.update_source_titles_bulk(jsonb) from public, anon, authenticated;
grant execute on function public.update_chunks_bulk(jsonb) to service_role;
grant execute on function public.update_source_titles_bulk(jsonb) to service_role;
