# Vector search (optional)

Cahoots doesn't need any of this. It is for people who want to experiment with retrieval on their own history.

The repo also has a retrieval pipeline that finds excerpts by meaning instead of phrases: on-device embeddings (`bge-small-en-v1.5`), Postgres with pgvector, hybrid search fused with reciprocal rank fusion, and a local reranker. It is for experimenting, needs Docker, and downloads about 410 MB of models.

```bash
pnpm exec supabase start             # local Postgres with pgvector
pnpm setup:env                       # writes data/db.json with its address and key
pnpm tsx scripts/ingest.mts --all    # redact, chunk, embed (minutes)
pnpm cards --db                      # same five cards, found by vector search
pnpm exec supabase stop              # your data stays in a Docker volume
```

The montage shows cards from `data/cards.json` when that file exists, and otherwise the ones in the database. `pnpm tsx scripts/ask.mts --card hardest_bug --show-excerpts` prints what one card would be written from. The database uses ports 55520 to 55524, 55527 and 55529; change them in `supabase/config.toml` and run `pnpm setup:env` again.

## Retrieval eval

`scripts/eval-retrieval.mts` scores search on a known-item set: queries you wrote about things you remember doing, each with the commit or date it should find. A hit is a chunk from that commit, or a session or note from that date, in the top 8. It reports hit@8 and MRR for plain vector search and several hybrid and rerank variants, and prints ranks only, never chunk text.

Write your own set from your own history. Pick commits or days you remember, and paraphrase what happened without reusing the commit's words, so the query tests meaning and not keywords:

```json
{ "project": "Lanternfish", "queries": [
  { "query": "the app froze when the list was empty", "commit": "a1b2c3d", "date": "2026-03-04" } ] }
```

Each query takes `query` plus a `commit` (short hash) and/or a `date` (`YYYY-MM-DD`, your time zone), and optionally a `project` it must come from. A set-level `project` also filters the search. `eval/example.json` is an invented set that shows the format; it won't score anything on your data. Run your own:

```bash
pnpm tsx scripts/eval-retrieval.mts --file path/to/your-set.json [--k 8] [--pool 40]
```

`--file` is required. The numbers below were measured on the author's own history on 2026-10-13: 29,908 chunks (282 sessions, 8,324 commits, 934 notes), with the local `bge-small-en-v1.5`. The sets behind them paraphrase private commits and are not published, so you can't reproduce these exact figures, only the method.

| Set | Search | hit@8 | MRR |
|---|---|---|---|
| One project (14 queries, project filter) | vector | 0.93 | **0.651** |
| | hybrid, keyword weight 1 (equal RRF) | 0.71 | 0.524 |
| | hybrid, keyword weight 0.5 | 0.93 | 0.577 |
| | hybrid, keyword weight 0.25 | 0.93 | 0.597 |
| | vector + rerank (top 40) | 0.86 | 0.633 |
| | **hybrid 0.25 + rerank (default)** | **0.93** | 0.642 |
| Cross-project (14 queries, whole corpus) | vector | 0.86 | **0.702** |
| | hybrid, keyword weight 1 (equal RRF) | 0.79 | 0.513 |
| | hybrid, keyword weight 0.5 | 0.86 | 0.544 |
| | hybrid, keyword weight 0.25 | 0.93 | 0.610 |
| | vector + rerank (top 40) | 0.86 | 0.750 |
| | **hybrid 0.25 + rerank (default)** | **1.00** | **0.929** |
| Story questions (12 queries from vault notes, whole corpus) | vector | 0.50 | 0.283 |
| | hybrid, keyword weight 1 | 0.42 | 0.163 |
| | vector + rerank (top 40) | 0.58 | 0.542 |
| | hybrid 0.25 + rerank (top 40) | 0.58 | 0.542 |
| | **hybrid 0.25 + rerank (top 120, default unscoped)** | **0.67** | **0.667** |

Session titles: each session chunk now starts with its session's title. Re-measured on the same sets, plain vector search improved (cross-project 0.86 / 0.702 → 0.93 / 0.758; single-project MRR 0.651 → 0.670). The default pipeline was unchanged on the story and cross-project sets, and mixed on the single-project set (hit@8 0.93 → 0.86, MRR 0.642 → 0.681). The titles are kept.

Rerank pool size: the whole-corpus sets gain from a bigger pool (story 0.542 → 0.667 MRR at 120, cross-project unchanged at 0.929), but the single-project set loses (0.642 at 40, 0.586 at 80, 0.617 at 120). `ask.mts` uses 40 when `--project` is set and 120 otherwise.

Card retrieval (`scripts/ask.mts`) defaults to hybrid search with keyword weight 0.25, then reranking with a local cross-encoder (`bge-reranker-base`, quantized, on-device). The story set is the hardest because its queries describe a moment rather than a change; 4 of its 12 targets are never retrieved by any variant. On the cross-project set it finds all 14 targets, and MRR goes from 0.70 to 0.93. On the single-project set it matches vector search on hit@8, with MRR 0.642 vs 0.651 (one query ranked a place lower). Equal-weight fusion hurt because the queries avoid the commits' wording; the reranker reads the query and chunk together, which fixes most of that. `--vector` switches to plain vector search.

Caveats: small sets (14, 14 and 12 queries), written during development rather than by independent annotators.
