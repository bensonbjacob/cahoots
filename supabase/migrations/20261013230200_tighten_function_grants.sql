-- The earlier `revoke ... from anon, authenticated` did nothing: those roles still inherit the
-- default EXECUTE grant to PUBLIC. Revoke from PUBLIC too and grant the service role explicitly.
revoke execute on function public.match_chunks(extensions.vector, text, int, text)
  from public, anon, authenticated;
revoke execute on function public.match_chunks_hybrid(text, extensions.vector, text, int, text, int)
  from public, anon, authenticated;
grant execute on function public.match_chunks(extensions.vector, text, int, text) to service_role;
grant execute on function public.match_chunks_hybrid(text, extensions.vector, text, int, text, int) to service_role;

-- Pin the trigger function's search_path (only pg_catalog's now() is used).
alter function public.set_updated_at() set search_path = '';
