import fs from 'node:fs'
import path from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/** `data/db.json` (written by first-run setup), read at call time from the working directory. */
function readDatabaseFile(): { url?: string; serviceKey?: string } {
  try {
    return JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ path.join(process.cwd(), 'data', 'db.json'), 'utf8'))
  } catch {
    return {}
  }
}

/** Service-role client: scripts and server code only. Bypasses RLS. Never import from a client component. */
export function createServiceClient(): SupabaseClient {
  // Dynamic names so Next doesn't inline a build-time value over the one read here.
  const env = process.env as Record<string, string | undefined>
  let url = env['NEXT_PUBLIC_SUPABASE' + '_URL']
  let key = env['SUPABASE_SERVICE_ROLE' + '_KEY']
  if (!url || !key) {
    const file = readDatabaseFile()
    url = url || file.url
    key = key || file.serviceKey
  }
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.local)')
  return createClient(url, key, { auth: { persistSession: false } })
}
