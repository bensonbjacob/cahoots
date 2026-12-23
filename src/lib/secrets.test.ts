import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSecrets, readSecret } from './secrets'

const fake = 'fake-' + 'k'.repeat(20)

describe('secrets', () => {
  it('parses KEY=value, export, quotes and comments', () => {
    const parsed = parseSecrets(`# comment\nA=1\nexport B="two words"\nC='three'\n\n  D = spaced \nnot a line\n`)
    expect(parsed).toEqual({ A: '1', B: 'two words', C: 'three', D: 'spaced' })
  })

  it('reads the first name that is set, env before file', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cahoots-secrets-'))
    const file = path.join(dir, 'secrets')
    writeFileSync(file, `OTHER=x\nWANTED_KEY=${fake}\n`)
    expect(readSecret(['MISSING', 'WANTED_KEY'], { file, env: {} })).toBe(fake)
    expect(readSecret(['WANTED_KEY'], { file, env: { WANTED_KEY: 'from-env' } })).toBe('from-env')
    expect(readSecret(['NOPE'], { file, env: {} })).toBeUndefined()
  })

  it('missing file is not an error', () => {
    expect(readSecret(['X'], { file: '/nonexistent/secrets', env: {} })).toBeUndefined()
  })

  it('env lookup can be limited to specific names', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cahoots-secrets-'))
    const file = path.join(dir, 'secrets')
    writeFileSync(file, `ANTHROPIC_API_KEY=${fake}\n`)
    // Claude Code's own ANTHROPIC_API_KEY in the process env must not be picked up.
    const v = readSecret(['APP_ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY'], {
      file,
      env: { ANTHROPIC_API_KEY: 'process-env-key' },
      envNames: ['APP_ANTHROPIC_API_KEY'],
    })
    expect(v).toBe(fake)
  })
})
