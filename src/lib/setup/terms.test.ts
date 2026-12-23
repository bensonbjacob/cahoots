import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { loadSettings } from './settings'
import { readTerms, saveNoTerms, saveTerms, validateTerms } from './terms'

const dir = mkdtempSync(path.join(os.tmpdir(), 'cahoots-terms-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const paths = (n: string) => ({ file: path.join(dir, n, 'terms.txt'), settingsFile: path.join(dir, n, 'settings.json') })

describe('terms', () => {
  it('writes one per line, mode 0600, and clears noPrivateTerms', () => {
    const d = paths('a')
    saveNoTerms(d)
    expect(loadSettings(d.settingsFile).noPrivateTerms).toBe(true)
    expect(saveTerms(['Jane Doe', ' jane doe ', 'Springfield'], d)).toEqual({ count: 2 })
    expect(readFileSync(d.file, 'utf8')).toBe('Jane Doe\nSpringfield\n')
    expect(statSync(d.file).mode & 0o777).toBe(0o600)
    expect(loadSettings(d.settingsFile).noPrivateTerms).toBe(false)
    expect(readTerms(d)).toEqual({ state: 'ok', count: 2, terms: ['Jane Doe', 'Springfield'] })
  })

  it('"nothing to add" leaves an existing file alone', () => {
    const d = paths('b')
    saveTerms(['Springfield'], d)
    saveNoTerms(d)
    expect(readFileSync(d.file, 'utf8')).toBe('Springfield\n')
    expect(loadSettings(d.settingsFile).noPrivateTerms).toBe(true)
  })

  it('rejects what the parser refuses without echoing other terms', () => {
    const d = paths('c')
    const r = saveTerms(['Springfield', 'x'], d)
    expect(r).toHaveProperty('error')
    expect(JSON.stringify(r)).not.toContain('Springfield')
    expect(validateTerms([])).toMatchObject({ ok: false })
    expect(validateTerms([])).toMatchObject({ reason: expect.stringContaining('your own name') })
    expect(validateTerms(['', '# comment'])).toMatchObject({ ok: false })
  })

  it('reports missing and invalid files', () => {
    const d = paths('d')
    expect(readTerms(d).state).toBe('missing')
    saveTerms(['Springfield'], d)
    writeFileSync(d.file, 'x\n')
    expect(readTerms(d).state).toBe('invalid')
  })
})
