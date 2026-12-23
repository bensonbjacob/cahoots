import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { ReadStream } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const streams: ReadStream[] = []
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    createReadStream: ((...args: Parameters<typeof actual.createReadStream>) => {
      const s = actual.createReadStream(...args)
      streams.push(s)
      return s
    }) as typeof actual.createReadStream,
  }
})

import { readTranscript } from './transcripts'

let dir: string
let file: string

const rec = (timestamp: string, i: number) =>
  JSON.stringify({
    type: 'assistant',
    sessionId: 's1',
    timestamp,
    cwd: '/h/dev/app',
    entrypoint: 'cli',
    message: { model: 'm', content: [{ type: 'text', text: `reply ${i}` }] },
  })

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cahoots-close-'))
  file = path.join(dir, 's1.jsonl')
  const lines = [rec('2026-09-01T10:00:00Z', 0), rec('not a date', 1), rec('2026-09-01T10:01:00Z', 2)]
  for (let i = 3; i < 2000; i++) lines.push(rec('2026-09-01T10:02:00Z', i))
  await writeFile(file, lines.join('\n') + '\n')
})
afterAll(() => rm(dir, { recursive: true, force: true }))

describe('readTranscript cleanup and timestamps', () => {
  it('destroys the file stream when the consumer breaks early', async () => {
    streams.length = 0
    for await (const m of readTranscript(file)) {
      expect(m.text).toBe('reply 0')
      break
    }
    expect(streams).toHaveLength(1)
    expect(streams[0].destroyed).toBe(true)
  })

  it('skips records whose timestamp does not parse', async () => {
    const texts: string[] = []
    for await (const m of readTranscript(file)) texts.push(m.text)
    expect(texts).toHaveLength(1999)
    expect(texts).not.toContain('reply 1')
  })
})
