// The body of scripts/ask.mts, callable more than once per process: `pnpm cards` runs every card
// through it so the embedding and rerank models load once instead of once per card.
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseAskArgs, runAsk, type AskDeps } from './ask-flow'
import { getAnthropicKey, writeCard } from './card'
import { searchChunks } from './store'
import { compilePrivateTerms } from '@/lib/redact'
import { loadPrivateTerms, requirePrivateTerms } from '@/lib/redact/private-terms-file'
import { nameMapFor } from '@/lib/projects/catalog'
import { loadCatalog, loadEdits } from '@/lib/projects/files'

// Loaded on first use: the installed package doesn't ship the database or model libraries, and a usage
// error never needs Supabase env.
let client: SupabaseClient | undefined
const db = async () => (client ??= (await import('@/lib/supabase/server')).createServiceClient())

export type Backend = Pick<AskDeps, 'search' | 'insertCard'>

/** The pgvector pipeline: hybrid search over what `ingest` stored. */
const databaseBackend: Backend = {
  search: async (query, opts) => searchChunks(await db(), (await import('@/lib/embed')).getEmbeddingProvider(), query, opts),
  insertCard: async (row) => await (await db()).from('cards').insert(row),
}

/** Runs one ask (argv as process.argv gives it). Returns the exit code; never exits itself. */
export async function askCli(argv: string[], backend: Backend = databaseBackend): Promise<number> {
  // The user's renames and hidden projects from data/, so new cards match the montage.
  const names = nameMapFor(await loadCatalog(), await loadEdits())

  const args = parseAskArgs(argv)

  // Before anything is retrieved: the card request is checked against these terms.
  let terms: ReturnType<typeof compilePrivateTerms> | null = null
  try {
    const count = requirePrivateTerms(undefined, { allowMissing: args.allowNoTerms })
    if (count > 0) terms = compilePrivateTerms(loadPrivateTerms())
  } catch (e) {
    console.error((e as Error).message)
    console.error('Create it from src/lib/redact/private-terms.example.txt, or pass --allow-no-private-terms.')
    return 1
  }

  return runAsk({ ...args, names, terms }, {
    ...backend,
    writeCard: (spec, matches, apiKey, model, names, terms) => writeCard(spec, matches, apiKey, undefined, model, names, terms),
    getKey: () => getAnthropicKey(),
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  })
}
