// Re-run redaction over everything already stored, with the current data/private-terms.txt.
// Usage: pnpm tsx scripts/reindex.mts [--apply]
// Without --apply it is a dry run: counts only, nothing is changed or deleted.
// Rewrites and re-embeds chunks whose text changes, retitles sources, and deletes rows that still fail the
// privacy check. Refuses to run without the terms file. Prints counts only, never stored text.
import { getEmbeddingProvider } from '@/lib/embed'
import { reindex } from '@/lib/rag/reindex'
import { redact } from '@/lib/redact'
import { requirePrivateTerms } from '@/lib/redact/private-terms-file'
import { createServiceClient } from '@/lib/supabase/server'

try {
  const terms = requirePrivateTerms()
  process.stderr.write(`private terms loaded: ${terms}\n`)
  console.log(JSON.stringify(await reindex(createServiceClient(), getEmbeddingProvider(), { apply: process.argv.includes('--apply') })))
} catch (e) {
  process.stderr.write(`FAILED: ${redact(e instanceof Error ? e.message : String(e)).text}\n`)
  process.exitCode = 1
}
