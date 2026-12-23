import { describe, expect, it } from 'vitest'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  capRaw,
  isAutomatedEntrypoint,
  isAutomatedSession,
  listTranscripts,
  pickTitle,
  readSessionTitle,
  type TitleCollector,
  readTranscript,
} from './transcripts'
import type { TranscriptMessage } from '../types'

const FIX = path.join(__dirname, '__fixtures__')

async function collect(file: string, opts?: { includeAutomated?: boolean }): Promise<TranscriptMessage[]> {
  const out: TranscriptMessage[] = []
  for await (const m of readTranscript(file, opts)) out.push(m)
  return out
}

describe('readTranscript', () => {
  it('emits prompts, text, tool_use and tool_result and skips everything else', async () => {
    const msgs = await collect(path.join(FIX, 'session.jsonl'))
    expect(msgs.map((m) => m.kind)).toEqual([
      'prompt',
      'text',
      'tool_use',
      'tool_result',
      'tool_use',
      'tool_result',
      'prompt',
      'prompt',
    ])
  })

  it('strips system-reminder blocks from human prompts', async () => {
    const [first] = await collect(path.join(FIX, 'session.jsonl'))
    expect(first).toMatchObject({
      kind: 'prompt',
      role: 'user',
      text: 'Add a fake button to the widget page',
      sessionId: 's1',
      project: 'Widget',
      cwd: '/Users/test/Developer/Widget',
      timestamp: '2026-09-01T10:01:00.000Z',
      line: 6,
    })
    expect(first.sourcePath).toBe(path.join(FIX, 'session.jsonl'))
  })

  it('formats tool_use as name + compact JSON and pairs results with tool names', async () => {
    const msgs = await collect(path.join(FIX, 'session.jsonl'))
    const use = msgs.find((m) => m.kind === 'tool_use')!
    expect(use.role).toBe('assistant')
    expect(use.toolName).toBe('Bash')
    expect(use.text).toBe('Bash {"command":"ls fake","description":"List"}')
    const result = msgs.find((m) => m.kind === 'tool_result')!
    expect(result.role).toBe('user')
    expect(result.toolName).toBe('Bash')
    expect(result.text).toBe('fake-output.txt')
  })

  it('leaves tool text under the 8,000-char cap whole', async () => {
    const msgs = await collect(path.join(FIX, 'session.jsonl'))
    const write = msgs.filter((m) => m.toolName === 'Write')
    expect(write).toHaveLength(2)
    expect(write[1].text).toMatch(/^y{5000,}$/)
  })

  it('caps long tool text before a boundary so no partial token survives', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.' + 'Q'.repeat(60)
    const ghp = 'ghp_' + 'F'.repeat(36)
    for (const secret of [jwt, ghp]) {
      for (const offset of [5, 20, 40]) {
        const pad = 'word '.repeat(2000).slice(0, 8000 - offset)
        const dir = await mkdtemp(path.join(os.tmpdir(), 'cahoots-cap-'))
        const file = path.join(dir, 's.jsonl')
        const base = { sessionId: 's', timestamp: '2026-09-01T10:00:00.000Z', cwd: '/x/Developer/W', entrypoint: 'cli' }
        await writeFile(
          file,
          [
            { ...base, type: 'assistant', message: { model: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: pad + ' ' + secret + ' tail' } }] } },
            { ...base, type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: pad + '"' + secret + '" tail' }] } },
          ]
            .map((r) => JSON.stringify(r))
            .join('\n'),
        )
        const msgs = await collect(file)
        await rm(dir, { recursive: true })
        expect(msgs).toHaveLength(2)
        for (const m of msgs) {
          expect(m.text.length).toBeLessThanOrEqual(8000)
          expect(m.text.length).toBeGreaterThan(7900)
          expect(m.text).not.toContain(secret.slice(0, 4))
        }
      }
    }
  })

  it('capRaw backs up to the last whitespace, quote or bracket', () => {
    expect(capRaw('short', 10)).toBe('short')
    expect(capRaw('abc def ghijklmnop', 10)).toBe('abc def')
    expect(capRaw('{"a":"bcdefghijk"}', 10)).toBe('{"a":')
    expect(capRaw('x'.repeat(20), 10)).toBe('')
  })

  it('keeps image prompt text and legacy origin-less prompts, skips sdk prompts', async () => {
    const prompts = (await collect(path.join(FIX, 'session.jsonl'))).filter((m) => m.kind === 'prompt')
    expect(prompts.map((p) => p.text)).toEqual([
      'Add a fake button to the widget page',
      '[Image #1] make it blue',
      'Legacy fake prompt with no origin field',
    ])
  })

  it('never emits thinking, synthetic errors or delegated subagent prompts', async () => {
    const main = await collect(path.join(FIX, 'session.jsonl'))
    expect(main.some((m) => m.text.includes('secret fake thought'))).toBe(false)
    expect(main.some((m) => m.text.includes('API Error'))).toBe(false)
    const sub = await collect(
      path.join(FIX, 'projects/-Users-test-Developer-Widget/s1/subagents/agent-a1.jsonl'),
    )
    expect(sub.map((m) => m.kind)).toEqual(['tool_use'])
  })
})

describe('automated sessions', () => {
  const BOT = path.join(FIX, 'automated.jsonl')

  it('skips sdk-* sessions by default', async () => {
    expect(await collect(BOT)).toEqual([])
  })

  it('includes them with includeAutomated and tags entrypoint', async () => {
    const msgs = await collect(BOT, { includeAutomated: true })
    expect(msgs.map((m) => m.kind)).toEqual(['text', 'tool_use'])
    for (const m of msgs) expect(m).toMatchObject({ entrypoint: 'sdk-py', isSidechain: false })
  })

  it('populates entrypoint and isSidechain on human sessions', async () => {
    const [first] = await collect(path.join(FIX, 'session.jsonl'))
    expect(first).toMatchObject({ entrypoint: 'cli', isSidechain: false })
    const sub = await collect(
      path.join(FIX, 'projects/-Users-test-Developer-Widget/s1/subagents/agent-a1.jsonl'),
    )
    expect(sub[0].isSidechain).toBe(true)
  })

  it('isAutomatedSession decides from the first user/assistant entrypoint', async () => {
    expect(await isAutomatedSession(BOT)).toBe(true)
    expect(await isAutomatedSession(path.join(FIX, 'session.jsonl'))).toBe(false)
    expect(await isAutomatedSession(path.join(FIX, 'untitled.jsonl'))).toBe(false)
  })

  it.each([
    ['sdk-py', true],
    ['sdk-ts', true],
    ['cli', false],
    ['claude-desktop', false],
    [undefined, false],
  ])('isAutomatedEntrypoint(%s) -> %s', (ep, expected) => {
    expect(isAutomatedEntrypoint(ep)).toBe(expected)
  })
})

describe('session project', () => {
  it('uses the first cwd of the file for every message, even after cd elsewhere', async () => {
    const msgs = await collect(path.join(FIX, 'cwd-change.jsonl'))
    expect(msgs).toHaveLength(3)
    expect(new Set(msgs.map((m) => m.project))).toEqual(new Set(['Widget']))
    expect(msgs[2].cwd).toBe('/Users/test/Notebook/Other')
  })
})

describe('readSessionTitle', () => {
  it('prefers the last custom title over ai titles', async () => {
    expect(await readSessionTitle(path.join(FIX, 'titled.jsonl'))).toBe('My fake custom title')
  })

  it('falls back to the last non-empty ai title', async () => {
    expect(await readSessionTitle(path.join(FIX, 'untitled.jsonl'))).toBe('Only fake ai title')
  })

  it('returns undefined when there is no title', async () => {
    expect(await readSessionTitle(path.join(FIX, 'session.jsonl'))).toBeUndefined()
  })
})

describe('titles collected during readTranscript', () => {
  async function both(file: string) {
    const titles: TitleCollector = {}
    for await (const m of readTranscript(file, { titles })) void m
    return pickTitle(titles)
  }

  it.each(['titled.jsonl', 'untitled.jsonl', 'session.jsonl'])('matches readSessionTitle for %s', async (name) => {
    const file = path.join(FIX, name)
    expect(await both(file)).toBe(await readSessionTitle(file))
  })

  it('keeps the last non-blank titles, custom winning, even when they trail the messages', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'title-'))
    const file = path.join(dir, 's.jsonl')
    const rec = (o: object) => JSON.stringify(o)
    await writeFile(
      file,
      [
        rec({ type: 'ai-title', aiTitle: 'first ai' }),
        rec({ type: 'user', sessionId: 's', timestamp: '2026-09-01T00:00:00Z', message: { content: 'hello' } }),
        rec({ type: 'ai-title', aiTitle: 'second ai' }),
        rec({ type: 'ai-title', aiTitle: '   ' }),
        rec({ type: 'custom-title', customTitle: 'first custom' }),
        rec({ type: 'custom-title', customTitle: 7 }),
        'not json -title"',
        rec({ type: 'custom-title', customTitle: 'last custom' }),
      ].join('\n'),
    )
    expect(await both(file)).toBe('last custom')
    expect(await readSessionTitle(file)).toBe('last custom')
    await rm(dir, { recursive: true })
  })
})

describe('listTranscripts', () => {
  it('finds session and subagent jsonl files only', async () => {
    const files = await listTranscripts(path.join(FIX, 'projects'))
    expect(files.map((f) => path.relative(path.join(FIX, 'projects'), f)).sort()).toEqual([
      '-Users-test-Developer-Widget/s1.jsonl',
      '-Users-test-Developer-Widget/s1/subagents/agent-a1.jsonl',
    ])
  })

  it('can exclude subagent transcripts', async () => {
    const files = await listTranscripts(path.join(FIX, 'projects'), { includeSubagents: false })
    expect(files).toHaveLength(1)
  })

  it('returns [] for a missing root', async () => {
    expect(await listTranscripts(path.join(FIX, 'nope'))).toEqual([])
  })

  it('skips a project folder it cannot read, reports it, and lists the rest', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'cahoots-tr-'))
    try {
      await mkdir(path.join(root, 'good'))
      await mkdir(path.join(root, 'locked'))
      await writeFile(path.join(root, 'good', 'a.jsonl'), '')
      await writeFile(path.join(root, 'locked', 'b.jsonl'), '')
      await chmod(path.join(root, 'locked'), 0o000)
      const bad: string[] = []
      const files = await listTranscripts(root, { onError: (dir) => bad.push(dir) })
      expect(files).toEqual([path.join(root, 'good', 'a.jsonl')])
      expect(bad).toEqual([path.join(root, 'locked')])
      await chmod(path.join(root, 'locked'), 0o700)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('does not throw on an unreadable folder when no onError is given', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'cahoots-tr-'))
    try {
      await mkdir(path.join(root, 'locked'))
      await chmod(path.join(root, 'locked'), 0o000)
      await expect(listTranscripts(root)).resolves.toEqual([])
      await chmod(path.join(root, 'locked'), 0o700)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
