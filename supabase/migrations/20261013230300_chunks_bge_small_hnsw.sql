-- ANN index for the local model (bge-small-en-v1.5, 384 dims). chunks.embedding is unsized so
-- other models can coexist, and HNSW needs a fixed dimension, hence an expression index on the
-- cast, partial on the model. A query only uses it if it repeats both exactly:
--   where embedding_model = 'local:Xenova/bge-small-en-v1.5'            (a literal, not a parameter)
--   order by embedding::extensions.vector(384) <=> q::extensions.vector(384)
-- Side effect: inserting a local-model row with the wrong dimension now fails, which is wanted.
create index chunks_embedding_bge_small_hnsw on public.chunks
  using hnsw ((embedding::extensions.vector(384)) extensions.vector_cosine_ops)
  where embedding_model = 'local:Xenova/bge-small-en-v1.5';
