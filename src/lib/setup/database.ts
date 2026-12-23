// Local Supabase, for the optional pgvector pipeline (`pnpm cards --db`): probe Docker and the containers, start the stack, hand out its address and key.
// Never runs `supabase db reset` or `supabase stop --no-backup`: the ingested data lives in the volume.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { supabaseCommand } from '@/lib/runtime'

export interface DatabaseStatus {
  docker: 'missing' | 'stopped' | 'running'
  /** 'other-project': another local Supabase project holds the ports. */
  state: 'stopped' | 'running' | 'other-project'
}

export interface CommandResult {
  code: number | null
  stdout: string
  stderr: string
  /** Set when the process could not start (e.g. ENOENT). */
  errorCode?: string
}

export interface DatabaseDeps {
  /** Run a command with stdin ignored and return everything it printed. Never rejects. */
  run: (cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number }) => Promise<CommandResult>
  readConfig: () => string | null
  cwd: string
}

export const START_EXCLUDES = 'realtime,storage-api,imgproxy,mailpit,edge-runtime,logflare,vector,supavisor,studio,postgres-meta'
export const DB_FILE = path.join('data', 'db.json')

export function runCommand(cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number } = {}): Promise<CommandResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const done = (r: CommandResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(r)
    }
    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          child.kill('SIGKILL')
          done({ code: null, stdout, stderr, errorCode: 'ETIMEDOUT' })
        }, opts.timeoutMs)
      : undefined
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('error', (e) => done({ code: null, stdout, stderr, errorCode: (e as NodeJS.ErrnoException).code ?? 'ERROR' }))
    child.on('close', (code) => done({ code, stdout, stderr }))
  })
}

function defaultDeps(): DatabaseDeps {
  const cwd = process.cwd()
  return {
    run: runCommand,
    cwd,
    readConfig: () => {
      try {
        return fs.readFileSync(/*turbopackIgnore: true*/ path.join(cwd, 'supabase', 'config.toml'), 'utf8')
      } catch {
        return null
      }
    },
  }
}

export function projectIdFromConfig(toml: string | null): string | null {
  return toml?.match(/^\s*project_id\s*=\s*"([^"]+)"/m)?.[1] ?? null
}

/** The host ports the stack publishes that matter for a clash: `[api] port` and `[db] port` (CLI defaults otherwise). */
export function portsFromConfig(toml: string | null): number[] {
  const found: Record<string, number> = {}
  let section = ''
  for (const line of (toml ?? '').split('\n')) {
    const header = line.match(/^\s*\[([^\]]+)\]/)
    if (header) section = header[1].trim()
    const port = line.match(/^\s*port\s*=\s*(\d+)/)
    if (port && !header) found[section] = Number(port[1])
  }
  return [found.api ?? 54321, found.db ?? 54322]
}

/** `KEY="value"` lines from `supabase status -o env` -> the database address and service key. */
export function parseStatusEnv(status: string): { url: string; serviceKey: string } | null {
  const get = (k: string) => status.match(new RegExp(`^${k}="?([^"\\n]+)"?$`, 'm'))?.[1]
  const url = get('API_URL')
  const serviceKey = get('SERVICE_ROLE_KEY')
  return url && serviceKey ? { url, serviceKey } : null
}

export async function probeDatabase(deps: Partial<DatabaseDeps> = {}): Promise<DatabaseStatus> {
  const d = { ...defaultDeps(), ...deps }
  try {
    const info = await d.run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeoutMs: 2500 })
    if (info.errorCode === 'ENOENT') return { docker: 'missing', state: 'stopped' }
    if (info.code !== 0) return { docker: 'stopped', state: 'stopped' }
    const ps = await d.run('docker', ['ps', '--format', '{{.Names}}\t{{.Ports}}'], { timeoutMs: 2500 })
    if (ps.code !== 0) return { docker: 'running', state: 'stopped' }
    const rows = ps.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [name, ports] = line.split('\t')
        return { name: name.trim(), ports: ports?.trim() }
      })
    const toml = d.readConfig()
    const id = projectIdFromConfig(toml)
    if (id && rows.some((r) => r.name === `supabase_db_${id}`)) return { docker: 'running', state: 'running' }
    // Another Supabase project only blocks us when it holds one of our ports (or we can't tell).
    const others = rows.filter((r) => r.name.startsWith('supabase_') && !(id && r.name.endsWith(`_${id}`)))
    if (!others.some((r) => r.name.startsWith('supabase_db_'))) return { docker: 'running', state: 'stopped' }
    if (others.some((r) => r.name.startsWith('supabase_db_') && r.ports === undefined)) return { docker: 'running', state: 'other-project' }
    const taken = new Set(others.flatMap((r) => [...(r.ports ?? '').matchAll(/:(\d+)->/g)].map((m) => Number(m[1]))))
    const clash = portsFromConfig(toml).some((p) => taken.has(p))
    return { docker: 'running', state: clash ? 'other-project' : 'stopped' }
  } catch {
    return { docker: 'stopped', state: 'stopped' }
  }
}

function supabase(d: DatabaseDeps, args: string[], timeoutMs: number): Promise<CommandResult> {
  const { cmd, args: first } = supabaseCommand(d.cwd)
  return d.run(cmd, [...first, ...args], { cwd: d.cwd, timeoutMs })
}

/**
 * Starts the stack if it's stopped, then applies pending migrations. `supabase start` on an empty
 * volume runs supabase/migrations itself; `migration up` afterwards is a no-op when they are applied
 * and catches a volume (running or not) that predates a newer migration.
 */
export async function startDatabase(deps: Partial<DatabaseDeps> = {}): Promise<void> {
  const d = { ...defaultDeps(), ...deps }
  const status = await probeDatabase(d)
  if (status.docker === 'missing') throw new Error('Docker is not installed.')
  if (status.docker === 'stopped') throw new Error('Docker is not running.')
  if (status.state === 'other-project') throw new Error('Another local Supabase project is running on the same ports.')
  if (status.state !== 'running') {
    const start = await supabase(d, ['start', '-x', START_EXCLUDES], 10 * 60_000)
    if (start.code !== 0) throw new Error(`supabase start failed (exit ${start.code ?? start.errorCode}).\n${tail(start.stderr)}`)
  }
  const up = await supabase(d, ['migration', 'up'], 2 * 60_000)
  if (up.code !== 0) throw new Error(`supabase migration up failed (exit ${up.code ?? up.errorCode}).\n${tail(up.stderr)}`)
}

function tail(s: string, n = 20): string {
  return s.trim().split('\n').slice(-n).join('\n')
}

export async function databaseEnv(deps: Partial<DatabaseDeps> = {}): Promise<{ url: string; serviceKey: string } | null> {
  const d = { ...defaultDeps(), ...deps }
  try {
    const r = await supabase(d, ['status', '-o', 'env'], 20_000)
    return r.code === 0 ? parseStatusEnv(r.stdout) : null
  } catch {
    return null
  }
}

export function writeDatabaseFile(env: { url: string; serviceKey: string }, cwd: string = process.cwd()): void {
  const file = path.join(cwd, DB_FILE)
  fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true })
  fs.writeFileSync(/*turbopackIgnore: true*/ file, JSON.stringify({ url: env.url, serviceKey: env.serviceKey }), { mode: 0o600 })
  fs.chmodSync(/*turbopackIgnore: true*/ file, 0o600)
}
