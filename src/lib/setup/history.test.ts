import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { probeHistory } from './history'

const fixtures = path.join(__dirname, '..', 'ingest', '__fixtures__', 'projects')
const dir = mkdtempSync(path.join(os.tmpdir(), 'cahoots-history-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('probeHistory', () => {
  it('counts top-level sessions only, with local dates', async () => {
    const settings = path.join(dir, 'settings.json')
    writeFileSync(settings, '{"cleanupPeriodDays": 365}')
    const h = await probeHistory({ transcriptsRoot: fixtures, claudeSettingsFile: settings })
    expect(h.sessions).toBe(1)
    expect(h.sessionsSince).toMatch(/^2026-09-0[12]$/)
    expect(h.sessionsUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(h.retentionDays).toBe(365)
  })

  it('leaves automated sessions out and uses mtime for the last date', async () => {
    const root = path.join(dir, 'root', 'proj')
    mkdirSync(root, { recursive: true })
    const rec = (ts: string, entrypoint: string) =>
      JSON.stringify({ type: 'user', timestamp: ts, entrypoint, message: { role: 'user', content: 'hello secret text' } }) + '\n'
    writeFileSync(path.join(root, 'a.jsonl'), '{"type":"mode"}\n' + rec('2026-03-05T12:00:00.000Z', 'cli'))
    writeFileSync(path.join(root, 'b.jsonl'), rec('2026-01-01T12:00:00.000Z', 'sdk-cli'))
    writeFileSync(path.join(root, 'c.jsonl'), '')
    const t = new Date(2026, 5, 15, 12)
    utimesSync(path.join(root, 'a.jsonl'), t, t)
    const h = await probeHistory({ transcriptsRoot: path.join(dir, 'root'), claudeSettingsFile: path.join(dir, 'nope.json') })
    expect(h).toEqual({ sessions: 1, sessionsSince: '2026-03-05', sessionsUntil: '2026-06-15', retentionDays: null })
  })

  it('handles a missing root', async () => {
    expect(await probeHistory({ transcriptsRoot: path.join(dir, 'gone'), claudeSettingsFile: path.join(dir, 'nope.json') })).toEqual({
      sessions: 0,
      sessionsSince: null,
      sessionsUntil: null,
      retentionDays: null,
    })
  })
})
