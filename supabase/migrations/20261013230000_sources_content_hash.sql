-- Skip unchanged sources on re-ingest. sha256 of the embedding model id plus every chunk's
-- ordinal, timestamp and content (see contentHash in src/lib/rag/store.ts). Null means "never
-- fully written", so the next run re-embeds. Only replace_chunks* sets it, in the same
-- transaction as the chunks it describes.
alter table public.sources add column content_hash text;
