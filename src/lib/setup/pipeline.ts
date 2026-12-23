// First-run pipeline: stats, then story cards, each a child process so Cancel can stop it. One run at a time; state lives on globalThis so it
// survives Next dev hot reloads. Screens only ever see our own wording, counts and project names.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { redact } from '@/lib/redact'
import { scriptArgs, userCommand } from '@/lib/runtime'
import { STEP_ORDER, sinceFor, type RunProgress, type SetupSettings, type StepId, type StepProgress } from './contract'

export const CARD_KINDS = ['hardest_bug', 'biggest_launch', 'late_night_fix', 'change_of_plan', 'proudest_moment'] as const

export type SpawnFn = (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess

export interface PipelineDeps {
  spawn: SpawnFn
  loadSettings: () => Promise<SetupSettings>
  hasKey: () => boolean | Promise<boolean>
  cwd: string
  /** Milliseconds between SIGTERM and SIGKILL on cancel. */
  killGraceMs: number
  now: () => Date
}

export class RunInProgressError extends Error {
  constructor() {
    super('A run is already in progress.')
  }
}

interface Live {
  progress: RunProgress
  child: ChildProcess | null
  cancelled: boolean
  running: boolean
  graceMs: number
}

const KEY = '__cahootsSetupRun'
const store = globalThis as unknown as Record<string, Live | undefined>

function live(): Live {
  return (store[KEY] ??= { progress: idle(), child: null, cancelled: false, running: false, graceMs: 5000 })
}

function idle(): RunProgress {
  return { state: 'idle', startedAt: null, finishedAt: null, steps: STEP_ORDER.map((id) => ({ id, state: 'pending' as const })) }
}

const snapshot = (): RunProgress => structuredClone(live().progress)

/** Test hook: forget any previous run. */
export function resetRun(): void {
  store[KEY] = undefined
}

function defaultDeps(): PipelineDeps {
  return {
    spawn: nodeSpawn as unknown as SpawnFn,
    loadSettings: async () => (await import('@/lib/setup/settings')).loadSettings(),
    hasKey: async () => (await import('@/lib/rag/card')).getAnthropicKey() !== undefined,
    cwd: process.cwd(),
    killGraceMs: 5000,
    now: () => new Date(),
  }
}

export function getProgress(): RunProgress {
  return snapshot()
}

export function startRun(deps?: Partial<PipelineDeps>): RunProgress {
  const l = live()
  if (l.running) throw new RunInProgressError()
  l.running = true
  l.cancelled = false
  l.child = null
  const now = (deps?.now ?? (() => new Date()))()
  l.progress = { ...idle(), state: 'running', startedAt: now.toISOString() }
  void (async () => {
    try {
      const d: PipelineDeps = { ...defaultDeps(), ...deps }
      l.graceMs = d.killGraceMs
      await execute(l, d)
    } catch (e) {
      console.error('[setup/run]', redact(e instanceof Error ? e.message : String(e)).text)
      if (!l.cancelled && l.progress.state === 'running') fail(l, undefined, { message: 'Something went wrong while setting up.', fix: 'Try again. If it keeps happening, restart Cahoots.' })
    } finally {
      l.running = false
      l.child = null
      if (l.progress.state === 'running') l.progress.state = 'failed'
      l.progress.finishedAt ??= new Date().toISOString()
    }
  })()
  return snapshot()
}

export function cancelRun(): RunProgress {
  const l = live()
  if (!l.running) return snapshot()
  l.cancelled = true
  l.progress.state = 'cancelled'
  l.progress.finishedAt = new Date().toISOString()
  for (const s of l.progress.steps) if (s.state === 'running') s.detail = 'Cancelled'
  if (l.child) killTree(l.child, l.graceMs)
  return snapshot()
}

function killTree(child: ChildProcess, graceMs: number): void {
  const send = (sig: NodeJS.Signals) => {
    try {
      if (child.pid) process.kill(-child.pid, sig)
      else child.kill(sig)
    } catch {
      try {
        child.kill(sig)
      } catch {
        // already gone
      }
    }
  }
  send('SIGTERM')
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) send('SIGKILL')
  }, graceMs)
  timer.unref?.()
  child.once('close', () => clearTimeout(timer))
}

const step = (l: Live, id: StepId): StepProgress => l.progress.steps.find((s) => s.id === id)!

function fail(l: Live, id: StepId | undefined, error: NonNullable<StepProgress['error']>): void {
  if (id) {
    const s = step(l, id)
    s.state = 'failed'
    s.error = error
  }
  if (!l.cancelled) {
    l.progress.state = 'failed'
    l.progress.finishedAt = new Date().toISOString()
  }
}

async function execute(l: Live, d: PipelineDeps): Promise<void> {
  const settings = await d.loadSettings()
  const since = sinceFor(settings.range, d.now())

  // stats
  step(l, 'stats').state = 'running'
  const stats = await runChild(l, d, scriptArgs('stats.ts', ['--write', ...(since ? ['--since', since] : [])]))
  if (l.cancelled) return
  if (stats.code !== 0) {
    logFailure('stats', stats.tail)
    return fail(l, 'stats', { message: "Couldn't build your plain stats.", fix: 'Make sure Claude Code has been used on this computer, then try again.', command: userCommand('stats') })
  }
  Object.assign(step(l, 'stats'), { state: 'done', detail: undefined })

  // cards
  if (l.cancelled) return
  const cards = step(l, 'cards')
  if (!(await d.hasKey())) {
    Object.assign(cards, { state: 'skipped', detail: 'No key: number cards only' })
  } else {
    cards.state = 'running'
    cards.done = 0
    cards.total = CARD_KINDS.length
    cards.detail = 'Reading your history, then writing five cards'
    const model = settings.model.match(/haiku|sonnet|opus/)?.[0] ?? 'sonnet'
    // One child for all five cards (scripts/cards.mts), so your history is read once; it
    // prints {"cardDone":kind,"ok":bool} per card. Cards it never reached count as not written.
    const c = await runChild(
      l,
      d,
      scriptArgs('cards.mts', ['--model', model, ...(since ? ['--since', since] : []), ...(settings.noPrivateTerms ? ['--allow-no-private-terms'] : [])]),
      {
        onOut: (line) => {
          const m = parseJson(line)
          if (m && typeof m.cardDone === 'string' && m.ok === true) cards.done = (cards.done ?? 0) + 1
        },
      },
    )
    if (l.cancelled) return
    if (c.code !== 0) logFailure('cards', c.tail)
    const failed = CARD_KINDS.length - (cards.done ?? 0)
    if (cards.done === 0) {
      return fail(l, 'cards', { message: "Couldn't write any cards.", fix: 'Check your key and model on the key screen, then try again.', command: userCommand('cards') })
    }
    Object.assign(cards, { state: 'done', detail: failed > 0 ? `${failed} ${failed === 1 ? 'card' : 'cards'} couldn't be written` : undefined })
  }
  l.progress.state = 'done'
  l.progress.finishedAt = d.now().toISOString()
}

function logFailure(what: string, tail: string[]): void {
  console.error(`[setup/run] ${what} failed:\n${redact(tail.join('\n')).text}`)
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
function parseJson(line: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(line)
    return isObj(v) ? v : null
  } catch {
    return null
  }
}

interface ChildResult {
  code: number | null
  /** Last ~20 stderr lines. Server-side only. */
  tail: string[]
}

function runChild(
  l: Live,
  d: PipelineDeps,
  args: string[],
  on: { onOut?: (line: string) => void } = {},
): Promise<ChildResult> {
  return new Promise((resolve) => {
    const tail: string[] = []
    const child = d.spawn(process.execPath, args, {
      cwd: d.cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
    l.child = child
    if (l.cancelled) killTree(child, l.graceMs)
    let settled = false
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      flush()
      if (l.child === child) l.child = null
      resolve({ code, tail })
    }
    const lineSplitter = (re: RegExp, handle: (line: string) => void) => {
      let buf = ''
      return {
        push(chunk: Buffer | string) {
          const parts = (buf + chunk.toString()).split(re)
          buf = parts.pop() ?? ''
          for (const p of parts) if (p.trim()) handle(p)
        },
        end() {
          if (buf.trim()) handle(buf)
          buf = ''
        },
      }
    }
    // After a cancel the child can still print while it dies; those lines must not touch the progress.
    const out = lineSplitter(/\n/, (line) => {
      if (!l.cancelled) on.onOut?.(line)
    })
    const err = lineSplitter(/[\r\n]+/, (line) => {
      tail.push(line)
      if (tail.length > 20) tail.shift()
    })
    const flush = () => {
      out.end()
      err.end()
    }
    child.stdout?.on('data', (c) => out.push(c))
    child.stderr?.on('data', (c) => err.push(c))
    child.on('error', () => finish(null))
    child.on('close', (code) => finish(code))
  })
}
