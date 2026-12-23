// Writes data/db.json with the local database's address and key, read from `supabase status` (the same
// file the /setup screens write). Scripts and the web server read it when the env vars aren't set.
// Usage: pnpm setup:env   (run after `pnpm exec supabase start`)
import { execFileSync } from 'node:child_process'
import { DB_FILE, parseStatusEnv, writeDatabaseFile } from '../src/lib/setup/database'

let status: string
try {
  status = execFileSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
} catch (e) {
  if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
    console.error('The Supabase CLI is not installed: run `pnpm install` and use `pnpm setup:env`.')
    process.exit(1)
  }
  console.error('Could not read `supabase status`. Is the local database running? Start it with `pnpm exec supabase start`.')
  process.exit(1)
}
const env = parseStatusEnv(status)
if (!env) {
  console.error('`supabase status` did not include the API address and key. Is the local database running?')
  process.exit(1)
}
writeDatabaseFile(env)
console.log(`Wrote ${DB_FILE} (database address and local key).`)
