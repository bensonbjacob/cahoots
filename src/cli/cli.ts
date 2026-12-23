// The `cahoots` command's decisions, kept apart from src/cli/main.ts (which starts processes) so
// they can be tested. Your data lives in ~/.cahoots (or CAHOOTS_HOME); the package is read-only.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

export const FIRST_PORT = 55530
const PORTS_TRIED = 10

export const HELP = `Cahoots: a year-in-review of your Claude Code history, made on your own computer.

  cahoots              open Cahoots in your browser (the first time, it walks you through setup)
  cahoots sample       look around with invented data; nothing of yours is read
  cahoots stats        count your sessions and commits again (no AI)
  cahoots cards        write the five story cards again (needs an Anthropic key)
  cahoots --version

Your data is in ~/.cahoots. Set CAHOOTS_HOME to keep it somewhere else.`

export type Action =
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'serve'; sample: boolean }
  | { kind: 'script'; file: 'stats.ts' | 'cards.mts'; args: string[] }
  | { kind: 'error'; message: string }

export function parseCli(argv: readonly string[]): Action {
  const [cmd, ...rest] = argv
  const alone = (action: Action): Action =>
    rest.length > 0 ? { kind: 'error', message: `"cahoots ${cmd}" takes no options, got "${rest.join(' ')}".` } : action
  switch (cmd) {
    case undefined:
      return { kind: 'serve', sample: false }
    case 'sample':
      return alone({ kind: 'serve', sample: true })
    case 'help':
    case '--help':
    case '-h':
      return { kind: 'help' }
    case '--version':
    case '-v':
      return { kind: 'version' }
    case 'stats':
      return { kind: 'script', file: 'stats.ts', args: ['--write', ...rest] }
    case 'cards':
      return { kind: 'script', file: 'cards.mts', args: rest }
    default:
      return { kind: 'error', message: `Unknown command "${cmd}".` }
  }
}

/** Creates the data folder, readable only by its owner. */
export function prepareHome(home: string): void {
  fs.mkdirSync(path.join(home, 'data'), { recursive: true, mode: 0o700 })
}

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })
}

export async function findPort(first = FIRST_PORT, free = isFree): Promise<number> {
  for (let p = first; p < first + PORTS_TRIED; p++) if (await free(p)) return p
  throw new Error(`Ports ${first} to ${first + PORTS_TRIED - 1} are all in use.`)
}

/** The page to open: the sample, your cards if they were built before, else setup. */
export function startPage(home: string, sample: boolean): string {
  if (sample) return '/montage?sample=1'
  return fs.existsSync(path.join(home, 'data', 'stats.json')) ? '/montage' : '/setup'
}
