import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { deleteKey, readStoredKey, saveKey } from './keystore'

const dir = mkdtempSync(path.join(os.tmpdir(), 'cahoots-keystore-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const KEY = 'sk-ant-' + 'dummy-key_123'

describe('keystore on macOS', () => {
  it('sends the key on stdin only, never in the argument list', async () => {
    const exec = vi.fn(() => '')
    const file = path.join(dir, 'mac1', 'key')
    expect(await saveKey(KEY, { platform: 'darwin', exec, file })).toBe('keychain')
    const [bin, args, input] = exec.mock.calls[0] as unknown as [string, string[], string]
    expect(bin).toBe('/usr/bin/security')
    expect(args).toEqual(['-i'])
    expect(JSON.stringify(args)).not.toContain(KEY)
    expect(input).toContain(KEY)
    expect(existsSync(file)).toBe(false)
  })

  it('reads it back without the key in arguments', () => {
    const exec = vi.fn(() => KEY + '\n')
    expect(readStoredKey({ platform: 'darwin', exec, file: path.join(dir, 'none') })).toEqual({ key: KEY, source: 'keychain' })
    expect(JSON.stringify(exec.mock.calls[0])).not.toContain(KEY)
  })

  it('falls back to the file when the Keychain fails, and reads it', async () => {
    const exec = vi.fn(() => {
      throw new Error('boom ' + KEY)
    })
    const file = path.join(dir, 'mac2', 'key')
    expect(await saveKey(KEY, { platform: 'darwin', exec, file })).toBe('file')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readStoredKey({ platform: 'darwin', exec, file })).toEqual({ key: KEY, source: 'file' })
  })

  it('refuses to put an odd key on a command line, using the file instead', async () => {
    const exec = vi.fn(() => '')
    const file = path.join(dir, 'mac3', 'key')
    expect(await saveKey('sk-ant-"; x', { platform: 'darwin', exec, file })).toBe('file')
    expect(exec).not.toHaveBeenCalled()
  })

  it('delete clears the Keychain and the file', async () => {
    const exec = vi.fn<(file: string, args: string[], input?: string) => string>(() => "")
    const file = path.join(dir, 'mac4', 'key')
    await saveKey(KEY, { platform: 'linux', exec, file })
    deleteKey({ platform: 'darwin', exec, file })
    expect(exec.mock.calls[0][1]).toEqual(['-i'])
    expect(exec.mock.calls[0][2]).toContain('delete-generic-password')
    expect(existsSync(file)).toBe(false)
  })
})

describe('keystore elsewhere', () => {
  it('uses a 0600 file and never runs a program', async () => {
    const exec = vi.fn(() => '')
    const file = path.join(dir, 'linux', 'nested', 'key')
    expect(await saveKey(KEY, { platform: 'linux', exec, file })).toBe('file')
    expect(readFileSync(file, 'utf8').trim()).toBe(KEY)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readStoredKey({ platform: 'linux', exec, file })?.source).toBe('file')
    expect(exec).not.toHaveBeenCalled()
  })

  it('returns undefined when nothing is stored', () => {
    expect(readStoredKey({ platform: 'linux', file: path.join(dir, 'absent') })).toBeUndefined()
  })
})
