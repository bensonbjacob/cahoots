import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

import { getSetupStatus } from './status'

const dir = mkdtempSync(path.join(os.tmpdir(), 'cahoots-status-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const history = async () => ({ sessions: 3, sessionsSince: '2026-01-02', sessionsUntil: '2026-11-01', retentionDays: null })
const base = {
  history,
  statsFile: path.join(dir, 'stats.json'),
  termsFile: path.join(dir, 'terms.txt'),
  settingsFile: path.join(dir, 'settings.json'),
  keySource: () => undefined,
}

describe('getSetupStatus', () => {
  it('fresh machine: nothing complete, no key', async () => {
    const s = await getSetupStatus(base)
    expect(s).toMatchObject({
      history: { sessions: 3 },
      terms: { state: 'missing', count: 0 },
      key: { present: false, source: null },
      settings: { range: 'year', noPrivateTerms: false },
      data: { stats: false },
      complete: false,
    })
  })

  it('reports key source, terms and stats', async () => {
    writeFileSync(path.join(dir, 'terms.txt'), 'Springfield\n')
    writeFileSync(path.join(dir, 'stats.json'), '{}')
    const s = await getSetupStatus({
      ...base,
      keySource: () => 'keychain',
    })
    expect(s.terms).toEqual({ state: 'ok', count: 1 })
    expect(s.key).toEqual({ present: true, source: 'keychain' })
    expect(s.data).toEqual({ stats: true })
    expect(s.complete).toBe(true)
    expect(JSON.stringify(s)).not.toContain('Springfield')
  })

  it('every part fails soft', async () => {
    const boom = async () => {
      throw new Error('x')
    }
    const s = await getSetupStatus({ ...base, history: boom })
    expect(s.history.sessions).toBe(0)
  })
})
