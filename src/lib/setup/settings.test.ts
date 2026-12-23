import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { DEFAULT_CARD_MODEL } from '@/lib/rag/card'
import { loadSettings, saveSettings } from './settings'

const dir = mkdtempSync(path.join(os.tmpdir(), 'cahoots-settings-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('settings', () => {
  it('defaults for a missing file', () => {
    expect(loadSettings(path.join(dir, 'missing.json'))).toEqual({ model: DEFAULT_CARD_MODEL, range: 'year', noPrivateTerms: false })
  })

  it('defaults for an invalid file', () => {
    const f = path.join(dir, 'bad.json')
    writeFileSync(f, '{"model":"gpt-9","range":"year"}')
    expect(loadSettings(f).model).toBe(DEFAULT_CARD_MODEL)
    writeFileSync(f, 'not json')
    expect(loadSettings(f).range).toBe('year')
  })

  it('merges partial saves and writes atomically', () => {
    const f = path.join(dir, 'sub', 's.json')
    saveSettings({ range: 'month' }, f)
    const next = saveSettings({ model: 'claude-haiku-5-5' }, f)
    expect(next).toEqual({ model: 'claude-haiku-5-5', range: 'month', noPrivateTerms: false })
    expect(loadSettings(f)).toEqual(next)
    expect(readdirSync(path.dirname(f))).toEqual(['s.json'])
  })

  it('rejects an unknown model', () => {
    expect(() => saveSettings({ model: 'nope' as never }, path.join(dir, 'x.json'))).toThrow()
  })
})
