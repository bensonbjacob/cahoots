import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { databaseEnv, parseStatusEnv, portsFromConfig, probeDatabase, projectIdFromConfig, startDatabase, writeDatabaseFile, type CommandResult } from './database'

const ok = (stdout = ''): CommandResult => ({ code: 0, stdout, stderr: '' })
const config = 'project_id = "lanternfish"\n'

function deps(handler: (cmd: string, args: string[]) => CommandResult) {
  const run = vi.fn(async (cmd: string, args: string[]) => handler(cmd, args))
  return { run, deps: { run, readConfig: () => config, cwd: '/repo' } }
}

describe('probeDatabase', () => {
  it('reports docker missing', async () => {
    const { deps: d } = deps(() => ({ code: null, stdout: '', stderr: '', errorCode: 'ENOENT' }))
    expect(await probeDatabase(d)).toEqual({ docker: 'missing', state: 'stopped' })
  })
  it('reports docker stopped when info fails', async () => {
    const { deps: d } = deps(() => ({ code: 1, stdout: '', stderr: 'daemon' }))
    expect(await probeDatabase(d)).toEqual({ docker: 'stopped', state: 'stopped' })
  })
  it('reports running for this project', async () => {
    const { deps: d } = deps((_, a) => (a[0] === 'ps' ? ok('supabase_db_lanternfish\nother\n') : ok('29')))
    expect(await probeDatabase(d)).toEqual({ docker: 'running', state: 'running' })
  })
  it('reports other-project', async () => {
    const { deps: d } = deps((_, a) => (a[0] === 'ps' ? ok('supabase_db_Harborlight\n') : ok('29')))
    expect(await probeDatabase(d)).toEqual({ docker: 'running', state: 'other-project' })
  })
  it('ignores another project that holds different ports', async () => {
    const toml = 'project_id = "Clone"\n[api]\nport = 55621\n[db]\nport = 55622\n'
    const ps = 'supabase_kong_Harborlight\t0.0.0.0:54321->8000/tcp\nsupabase_db_Harborlight\t0.0.0.0:54322->5432/tcp\n'
    const run = vi.fn(async (_: string, a: string[]) => (a[0] === 'ps' ? ok(ps) : ok('29')))
    expect(await probeDatabase({ run, readConfig: () => toml, cwd: '/r' })).toEqual({ docker: 'running', state: 'stopped' })
  })
  it('reports other-project when another project holds one of our ports', async () => {
    const toml = 'project_id = "Clone"\n[api]\nport = 55621\n[db]\nport = 54322\n'
    const ps = 'supabase_db_Harborlight\t0.0.0.0:54322->5432/tcp, [::]:54322->5432/tcp\n'
    const run = vi.fn(async (_: string, a: string[]) => (a[0] === 'ps' ? ok(ps) : ok('29')))
    expect(await probeDatabase({ run, readConfig: () => toml, cwd: '/r' })).toEqual({ docker: 'running', state: 'other-project' })
  })
  it('reports stopped when no database container runs', async () => {
    const { deps: d } = deps((_, a) => (a[0] === 'ps' ? ok('nginx\n') : ok('29')))
    expect(await probeDatabase(d)).toEqual({ docker: 'running', state: 'stopped' })
  })
  it('never throws', async () => {
    const d = { run: async () => { throw new Error('boom') }, readConfig: () => config, cwd: '/r' }
    expect(await probeDatabase(d)).toEqual({ docker: 'stopped', state: 'stopped' })
  })
})

describe('startDatabase', () => {
  const stopped = (a: string[]) => (a[0] === 'ps' ? ok('') : ok('29'))
  it('starts with the exclude list, then applies migrations', async () => {
    const { run, deps: d } = deps((cmd, a) => (cmd === 'docker' ? stopped(a) : ok()))
    await startDatabase(d)
    const calls = run.mock.calls.filter(([c]) => c !== 'docker')
    expect(calls[0][0]).toBe('/repo/node_modules/.bin/supabase')
    expect(calls[0][1]).toEqual(['start', '-x', 'realtime,storage-api,imgproxy,mailpit,edge-runtime,logflare,vector,supavisor,studio,postgres-meta'])
    expect(calls[1][1]).toEqual(['migration', 'up'])
    expect(JSON.stringify(run.mock.calls)).not.toMatch(/reset|no-backup/)
  })
  it('refuses for another project and for docker stopped', async () => {
    const other = deps((_, a) => (a[0] === 'ps' ? ok('supabase_db_Other') : ok('29')))
    await expect(startDatabase(other.deps)).rejects.toThrow(/Another local Supabase/)
    const down = deps(() => ({ code: 1, stdout: '', stderr: '' }))
    await expect(startDatabase(down.deps)).rejects.toThrow(/not running/)
  })
  it('only applies migrations when already running', async () => {
    const { run, deps: d } = deps((_, a) => (a[0] === 'ps' ? ok('supabase_db_lanternfish') : ok('29')))
    await startDatabase(d)
    const calls = run.mock.calls.filter(([c]) => c !== 'docker')
    expect(calls.map(([, a]) => a)).toEqual([['migration', 'up']])
  })
  it('throws when start fails', async () => {
    const { deps: d } = deps((cmd, a) => (cmd === 'docker' ? stopped(a) : { code: 1, stdout: '', stderr: 'port in use' }))
    await expect(startDatabase(d)).rejects.toThrow(/supabase start failed/)
  })
})

describe('databaseEnv and files', () => {
  const status = 'API_URL="http://127.0.0.1:54321"\nSERVICE_ROLE_KEY="svc"\n'
  it('parses status output', () => {
    expect(parseStatusEnv(status)).toEqual({ url: 'http://127.0.0.1:54321', serviceKey: 'svc' })
    expect(parseStatusEnv('nothing')).toBeNull()
  })
  it('reads env from the pinned CLI, null on failure', async () => {
    const good = deps(() => ok(status))
    expect(await databaseEnv(good.deps)).toEqual({ url: 'http://127.0.0.1:54321', serviceKey: 'svc' })
    expect(good.run.mock.calls[0][1]).toEqual(['status', '-o', 'env'])
    expect(await databaseEnv(deps(() => ({ code: 1, stdout: '', stderr: '' })).deps)).toBeNull()
  })
  it('writes data/db.json with mode 600', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cahoots-db-'))
    writeDatabaseFile({ url: 'u', serviceKey: 'k' }, dir)
    const f = path.join(dir, 'data', 'db.json')
    expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toEqual({ url: 'u', serviceKey: 'k' })
    expect(fs.statSync(f).mode & 0o777).toBe(0o600)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  it('reads project_id', () => {
    expect(projectIdFromConfig(config)).toBe('lanternfish')
    expect(projectIdFromConfig(null)).toBeNull()
  })
  it('reads the api and db ports, defaulting when a section is silent', () => {
    expect(portsFromConfig('[api]\nport = 55621\n[db]\nmajor_version = 17\nport = 55622\nshadow_port = 55620\n')).toEqual([55621, 55622])
    expect(portsFromConfig('project_id = "x"\n')).toEqual([54321, 54322])
    expect(portsFromConfig(null)).toEqual([54321, 54322])
  })
})
