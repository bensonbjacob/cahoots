// Ingest Claude Code sessions, git history and vault notes into local Supabase.
// Usage: pnpm tsx scripts/ingest.mts --project my-app [--max-sessions 50]
//        pnpm tsx scripts/ingest.mts --all
//        pnpm tsx scripts/ingest.mts --all --dry-run   (no DB, no embedding: runs every privacy check only)
//        pnpm tsx scripts/ingest.mts --all --since 2026-01-01 [--until 2026-06-30]
//   --since/--until (YYYY-MM-DD, until inclusive) ingest only sessions, commits and notes in that range, read the
//   same way as `pnpm stats --since`. Sources outside it are skipped, never deleted, and a ranged run prunes nothing.
//        pnpm tsx scripts/ingest.mts --all --transcripts ~/old-backup/projects
//   --transcripts reads sessions from another copy of ~/.claude/projects (git and notes still come from the
//   live folders); it cannot be combined with --purge-hidden.
// Refuses to run without data/private-terms.txt unless --allow-no-private-terms is passed.
// Projects are the ones stats detects from your Claude Code sessions, wherever they live.
// Prints counts only, never transcript text; a failed project gets one redacted error line.
// The logic lives in src/lib/rag/ingest.ts.
import { loadIngestSources, runIngestCli } from '@/lib/rag/ingest'
import { getEmbeddingProvider } from '@/lib/embed'
import { createServiceClient } from '@/lib/supabase/server'

process.exitCode = await runIngestCli(process.argv.slice(2), {
  loadSources: ({ transcripts }) => loadIngestSources({ transcripts }),
  createDb: createServiceClient,
  embedder: getEmbeddingProvider(),
})
