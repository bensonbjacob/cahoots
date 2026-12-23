import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const SECRETS_FILE = path.join(os.homedir(), '.claude-secrets')

/** Parse `KEY=value` / `export KEY=value` lines; quotes stripped, comments and junk ignored. */
export function parseSecrets(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const m = raw.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (!m) continue
    let v = m[2]
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

/**
 * First non-empty value among `names`: process env first (limited to `envNames`, default all
 * names), then ~/.claude-secrets. Never logs values.
 */
export function readSecret(
  names: string[],
  opts: { file?: string; env?: Record<string, string | undefined>; envNames?: string[] } = {},
): string | undefined {
  const env = opts.env ?? process.env
  for (const n of opts.envNames ?? names) if (env[n]) return env[n]
  let file: Record<string, string> = {}
  try {
    file = parseSecrets(readFileSync(opts.file ?? SECRETS_FILE, 'utf8'))
  } catch {
    return undefined
  }
  for (const n of names) if (file[n]) return file[n]
  return undefined
}
