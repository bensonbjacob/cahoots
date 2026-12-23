import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunProgress, SetupSettings } from './contract'
import { RunInProgressError, cancelRun, getProgress, resetRun, startRun, type PipelineDeps } from './pipeline'

class FakeChild extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  pid = undefined
  exitCode: number | null = null
  signalCode: string | null = null
  killed: string[] = []
  kill(sig: string) {
    this.killed.push(sig)
    return true
  }
  exit(code: number) {
    this.exitCode = code
    this.emit('close', code)
  }
}

const settings: SetupSettings = { model: 'claude-sonnet-5-5', range: 'year', noPrivateTerms: false }

function setup(over: { key?: boolean; settings?: SetupSettings } = {}) {
  const children: FakeChild[] = []
  const calls: { args: string[]; env: Record<string, string | undefined> }[] = []
  const spawn = vi.fn((_cmd: string, args: string[], opts: { env?: Record<string, string | undefined> }) => {
    const c = new FakeChild()
    children.push(c)
    calls.push({ args, env: opts.env ?? {} })
    return c as never
  })
  const deps: Partial<PipelineDeps> = {
    spawn: spawn as never,
    loadSettings: async () => over.settings ?? settings,
    hasKey: () => over.key ?? true,
    cwd: '/repo',
    killGraceMs: 10,
    now: () => new Date('2026-11-23T12:00:00Z'),
  }
  return { deps, children, calls }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
async function until(cond: () => boolean) {
  for (let i = 0; i < 200 && !cond(); i++) await tick()
  if (!cond()) throw new Error('timed out waiting')
}
const stepOf = (p: RunProgress, id: string) => p.steps.find((s) => s.id === id)!

beforeEach(() => {
  resetRun()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('pipeline', () => {
  it('makes the number cards, then the story cards, and reports progress', async () => {
    const { deps, children, calls } = setup()
    expect(startRun(deps).state).toBe('running')
    await until(() => children.length === 1)
    expect(calls[0].args).toEqual(['--import', 'tsx', 'scripts/stats.ts', '--write', '--since', '2026-01-01'])
    children[0].exit(0)
    await until(() => children.length === 2)
    expect(calls[1].args).toEqual(['--import', 'tsx', 'scripts/cards.mts', '--model', 'sonnet', '--since', '2026-01-01'])
    expect(JSON.stringify(calls.map((c) => c.args))).not.toMatch(/sk-ant/)
    for (let i = 0; i < 5; i++) {
      children[1].stdout.write(`{"cardDone":"kind${i}","ok":true}\n`)
      await until(() => stepOf(getProgress(), 'cards').done === i + 1)
    }
    children[1].exit(0)
    await until(() => getProgress().state === 'done')
    expect(getProgress().steps.map((s) => s.state)).toEqual(['done', 'done'])
    expect(stepOf(getProgress(), 'cards')).toMatchObject({ done: 5, total: 5 })
    expect(getProgress().finishedAt).toBeTruthy()
  })

  it('passes --allow-no-private-terms only when chosen, and no --since for everything', async () => {
    const { deps, children, calls } = setup({ settings: { ...settings, range: 'all', noPrivateTerms: true } })
    startRun(deps)
    await until(() => children.length === 1)
    expect(calls[0].args).toEqual(['--import', 'tsx', 'scripts/stats.ts', '--write'])
    children[0].exit(0)
    await until(() => children.length === 2)
    expect(calls[1].args).toEqual(['--import', 'tsx', 'scripts/cards.mts', '--model', 'sonnet', '--allow-no-private-terms'])
  })

  it('finishes with the number cards when there is no key', async () => {
    const { deps, children } = setup({ key: false })
    startRun(deps)
    await until(() => children.length === 1)
    children[0].exit(0)
    await until(() => getProgress().state === 'done')
    expect(stepOf(getProgress(), 'cards')).toMatchObject({ state: 'skipped', detail: 'No key: number cards only' })
    expect(children).toHaveLength(1)
  })

  it('fails stats on a non-zero exit', async () => {
    const { deps, children } = setup()
    startRun(deps)
    await until(() => children.length === 1)
    children[0].stderr.write('boom with transcript text\n')
    children[0].exit(1)
    await until(() => getProgress().state === 'failed')
    const s = stepOf(getProgress(), 'stats')
    expect(s.state).toBe('failed')
    expect(JSON.stringify(s)).not.toMatch(/transcript text/)
  })

  it('one failed card does not fail the run; all failing does', async () => {
    const a = setup()
    startRun(a.deps)
    for (let i = 0; i < 1; i++) {
      await until(() => a.children.length === i + 1)
      a.children[i].exit(0)
    }
    await until(() => a.children.length === 2)
    for (let i = 0; i < 5; i++) a.children[1].stdout.write(`{"cardDone":"kind${i}","ok":${i !== 3}}\n`)
    a.children[1].exit(1)
    await until(() => getProgress().state === 'done')
    expect(stepOf(getProgress(), 'cards')).toMatchObject({ state: 'done', done: 4, detail: "1 card couldn't be written" })

    resetRun()
    const b = setup()
    startRun(b.deps)
    for (let i = 0; i < 1; i++) {
      await until(() => b.children.length === i + 1)
      b.children[i].exit(0)
    }
    await until(() => b.children.length === 2)
    for (let i = 0; i < 5; i++) b.children[1].stdout.write(`{"cardDone":"kind${i}","ok":false}\n`)
    b.children[1].exit(1)
    await until(() => getProgress().state === 'failed')
    expect(stepOf(getProgress(), 'cards').state).toBe('failed')
  })

  it('counts cards the cards child never reached as not written', async () => {
    const { deps, children } = setup()
    startRun(deps)
    for (let i = 0; i < 1; i++) {
      await until(() => children.length === i + 1)
      children[i].exit(0)
    }
    await until(() => children.length === 2)
    children[1].stdout.write('{"cardDone":"kind0","ok":true}\n== A title ==\n{"not":"a card line"}\n')
    children[1].exit(1)
    await until(() => getProgress().state === 'done')
    expect(stepOf(getProgress(), 'cards')).toMatchObject({ state: 'done', done: 1, detail: "4 cards couldn't be written" })
  })

  it('allows one run at a time', async () => {
    const { deps, children } = setup()
    startRun(deps)
    await until(() => children.length === 1)
    expect(() => startRun(deps)).toThrow(RunInProgressError)
    children[0].exit(1)
    await until(() => getProgress().state === 'failed')
    expect(() => startRun(setup().deps)).not.toThrow()
  })

  it('cancel kills the child, ends cancelled, runs no more steps', async () => {
    const { deps, children } = setup()
    startRun(deps)
    await until(() => children.length === 1)
    const p = cancelRun()
    expect(p.state).toBe('cancelled')
    expect(children[0].killed).toContain('SIGTERM')
    await until(() => children[0].killed.includes('SIGKILL'))
    children[0].exit(null as never)
    await tick()
    await tick()
    expect(children).toHaveLength(1)
    expect(getProgress().state).toBe('cancelled')
    expect(startRun(setup().deps).state).toBe('running')
  })

  it('ignores output a child prints after cancel', async () => {
    const { deps, children } = setup()
    startRun(deps)
    await until(() => children.length === 1)
    children[0].exit(0)
    await until(() => children.length === 2)
    children[1].stdout.write('{"cardDone":"a","ok":true}\n')
    await until(() => stepOf(getProgress(), 'cards').done === 1)
    cancelRun()
    children[1].stdout.write('{"cardDone":"b","ok":true}\n')
    await tick()
    await tick()
    const cards = stepOf(getProgress(), 'cards')
    expect(cards.detail).toBe('Cancelled')
    expect(cards.done).toBe(1)
  })

  it('cancel with nothing running returns the current progress', () => {
    expect(cancelRun().state).toBe('idle')
  })
})
