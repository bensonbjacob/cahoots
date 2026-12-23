// Entry point of the `cahoots` command. Bundled to bin/cahoots.mjs by scripts/pack-cli.mts.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scriptArgs } from '@/lib/runtime'
import { findPort, HELP, parseCli, prepareHome, startPage } from './cli'

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const home = path.resolve(process.env.CAHOOTS_HOME || path.join(os.homedir(), '.cahoots'))

/** Runs a command in the data folder with this terminal's output; resolves to its exit code. */
function run(cmd: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: home, stdio: ['ignore', 'inherit', 'inherit'] })
    child.on('error', reject)
    child.on('close', (code) => resolve(code ?? 1))
  })
}

async function waitUntilUp(url: string, stopped: () => boolean): Promise<boolean> {
  for (let i = 0; i < 100 && !stopped(); i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return true
    await new Promise((r) => setTimeout(r, 200))
  }
  return false
}

function openBrowser(url: string): void {
  if (process.env.CAHOOTS_NO_OPEN) return
  const child = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore', detached: true })
  child.on('error', () => {}) // the address is printed anyway
  child.unref()
}

async function serve(sample: boolean): Promise<number> {
  const port = await findPort()
  const origin = `http://127.0.0.1:${port}`
  const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', appDir, '-H', '127.0.0.1', '-p', String(port)], {
    cwd: home,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  let exit: number | undefined
  const closed = new Promise<number>((resolve) => {
    server.on('error', () => resolve((exit = 1)))
    server.on('close', (code) => resolve((exit = code ?? 0)))
  })
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.kill(signal))
  if (!(await waitUntilUp(origin, () => exit !== undefined))) {
    server.kill()
    console.error('Cahoots did not start.')
    return 1
  }
  const url = origin + startPage(home, sample)
  console.log(`Cahoots is running at ${url}\nPress Ctrl+C to stop it.`)
  openBrowser(url)
  return closed
}

async function main(): Promise<number> {
  const action = parseCli(process.argv.slice(2))
  if (action.kind === 'help') {
    console.log(HELP)
    return 0
  }
  if (action.kind === 'version') {
    console.log(JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version)
    return 0
  }
  if (action.kind === 'error') {
    console.error(`${action.message}\n\n${HELP}`)
    return 2
  }
  prepareHome(home)
  Object.assign(process.env, {
    CAHOOTS_APP_DIR: appDir,
    NEXT_TELEMETRY_DISABLED: '1',
    DO_NOT_TRACK: '1',
  })
  if (action.kind === 'serve') return serve(action.sample)
  return run(process.execPath, scriptArgs(action.file, action.args))
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof Error ? e.message : String(e))
    process.exit(1)
  },
)
