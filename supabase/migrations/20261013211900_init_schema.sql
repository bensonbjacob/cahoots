-- Cahoots: sources (sessions, commits, notes), redacted chunks with embeddings, generated cards.
-- Single-user and local. RLS is on with no policies, so only the service role can read or write.

create extension if not exists vector with schema extensions;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('session', 'commit', 'note')),
  project text not null,
  -- sessionId for sessions, commit hash for commits, file path for notes
  external_id text not null,
  title text,
  started_at timestamptz,
  ended_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, external_id)
);

create table public.chunks (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.sources (id) on delete cascade,
  ordinal int not null,
  -- Always redacted text. Never insert raw transcript text here.
  content text not null,
  occurred_at timestamptz,
  -- Dimensions depend on the embedding model, so the column is unsized and
  -- every query filters on embedding_model. Add an HNSW index once the
  -- provider is fixed (it needs a fixed dimension).
  embedding extensions.vector,
  embedding_model text,
  redaction_counts jsonb not null default '{}'::jsonb,
  fts tsvector generated always as (to_tsvector('english', content)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_id, ordinal)
);

create index chunks_source_idx on public.chunks (source_id);
create index chunks_model_idx on public.chunks (embedding_model);
create index chunks_fts_idx on public.chunks using gin (fts);

create table public.cards (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  title text not null,
  body text not null,
  -- [{ chunk_id, source_kind, external_id, project, occurred_at }]
  citations jsonb not null default '[]'::jsonb,
  query text,
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger sources_updated_at before update on public.sources
  for each row execute function public.set_updated_at();
create trigger chunks_updated_at before update on public.chunks
  for each row execute function public.set_updated_at();
create trigger cards_updated_at before update on public.cards
  for each row execute function public.set_updated_at();

alter table public.sources enable row level security;
alter table public.chunks enable row level security;
alter table public.cards enable row level security;

-- Cosine-similarity search over one embedding model, optionally scoped to a project.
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
  from public.chunks c
  join public.sources s on s.id = c.source_id
  where c.embedding_model = model
    and c.embedding is not null
    and (filter_project is null or s.project = filter_project)
  order by c.embedding <=> query_embedding
  limit match_count;
$$;

revoke execute on function public.match_chunks from anon, authenticated;
