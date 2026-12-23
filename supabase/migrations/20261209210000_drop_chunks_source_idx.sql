-- Perf review 2026-12-09, finding 6: chunks_source_idx (source_id) duplicates the leading column of
-- the unique (source_id, ordinal) index, so every chunk insert maintained a second btree for nothing.
-- chunks_model_idx stays until pg_stat_user_indexes on the real database shows it unused.
drop index if exists public.chunks_source_idx;
