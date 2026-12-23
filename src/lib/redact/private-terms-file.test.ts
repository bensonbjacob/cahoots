import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setPrivateTerms } from './index'
import { privateTermsLoaded, requirePrivateTerms } from './private-terms-file'

describe('requirePrivateTerms file permissions', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cahoots-terms-perm-'))
  })
  afterEach(() => {
    setPrivateTerms(null)
    vi.restoreAllMocks()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('tightens a group- or world-readable file to 0600 and warns with the filename only', () => {
    const file = path.join(dir, 'terms.txt')
    fs.writeFileSync(file, 'Copperline\n', { mode: 0o644 })
    fs.chmodSync(file, 0o644)
    const warn = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    expect(requirePrivateTerms(file)).toBe(1)
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    const msg = warn.mock.calls.map((c) => String(c[0])).join('')
    expect(msg).toContain('terms.txt')
    expect(msg).not.toContain(dir)
    expect(msg).not.toContain('Copperline')
  })

  it('stays silent for an owner-only file', () => {
    const file = path.join(dir, 'terms.txt')
    fs.writeFileSync(file, 'Copperline\n')
    fs.chmodSync(file, 0o600)
    const warn = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    requirePrivateTerms(file)
    expect(warn).not.toHaveBeenCalled()
  })

  it('privateTermsLoaded reports whether any terms loaded', () => {
    const file = path.join(dir, 'terms.txt')
    expect(requirePrivateTerms(file, { allowMissing: true })).toBe(0)
    fs.writeFileSync(file, 'Copperline\n', { mode: 0o600 })
    requirePrivateTerms(file)
    expect(privateTermsLoaded()).toBe(true)
  })

  it('privateTermsLoaded goes false when the file later goes missing', () => {
    const file = path.join(dir, 'terms.txt')
    fs.writeFileSync(file, 'Copperline\n', { mode: 0o600 })
    requirePrivateTerms(file)
    expect(privateTermsLoaded()).toBe(true)
    fs.rmSync(file)
    expect(requirePrivateTerms(file, { allowMissing: true })).toBe(0)
    expect(privateTermsLoaded()).toBe(false)
  })

  it('privateTermsLoaded goes false when terms are cleared', () => {
    const file = path.join(dir, 'terms.txt')
    fs.writeFileSync(file, 'Copperline\n', { mode: 0o600 })
    requirePrivateTerms(file)
    setPrivateTerms(null)
    expect(privateTermsLoaded()).toBe(false)
  })
})
