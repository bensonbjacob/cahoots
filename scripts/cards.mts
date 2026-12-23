// Writes the five story cards from the files on disk (sessions, git log, notes) into data/cards.json.
// Usage: pnpm cards [--since YYYY-MM-DD [--until YYYY-MM-DD]] [--model haiku|sonnet|opus] [--tz Europe/Berlin] [--project X]
//   --db: search the local pgvector database instead (run ingest first) and save the cards there.
import { existsSync } from 'node:fs'
import { cardRunArgs, runCards } from '@/lib/rag/cards-run'

const flags = process.argv.slice(2)
let runs: string[][]
try {
  runs = cardRunArgs(flags.filter((f) => f !== '--db'))
} catch (e) {
  console.error((e as Error).message)
  process.exit(2)
}
// Like tsx --env-file: values already in the environment win.
if (existsSync('.env.local')) process.loadEnvFile('.env.local')
// Imported after the env file is loaded, in case a module reads env when it loads.
const { askCli } = await import('@/lib/rag/ask-cli')
const { directBackend } = await import('@/lib/rag/direct')
// One backend for all five cards, so the history is read once.
const backend = flags.includes('--db') ? undefined : directBackend()
const code = await runCards(
  runs,
  (args) => askCli(['tsx', 'scripts/ask.mts', ...args], backend),
  (kind, e) => console.error(`\n${kind}: not written. ${(e as Error).message}\n`),
  // One JSON line per card on stdout: the setup screen counts these for its progress bar.
  (kind, ok) => console.log(JSON.stringify({ cardDone: kind, ok })),
)
process.exit(code)
