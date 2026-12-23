import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { KeySource } from './contract'

const SERVICE = 'cahoots'
const ACCOUNT = 'anthropic-api-key'
const SECURITY = '/usr/bin/security'

export interface KeystoreDeps {
  platform?: NodeJS.Platform
  /** Runs a program and returns stdout; throws on a non-zero exit. `input` goes to stdin. */
  exec?: (file: string, args: string[], input?: string) => string
  /** The key file used when there is no Keychain. */
  file?: string
}

type StoredKeySource = Extract<KeySource, 'keychain' | 'file'>

const defaultExec = (file: string, args: string[], input?: string) =>
  execFileSync(file, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], timeout: 10_000 })

const keyFile = (deps: KeystoreDeps) => deps.file ?? path.join(process.cwd(), 'data', 'anthropic-key')
const keychainAvailable = (deps: KeystoreDeps) => (deps.platform ?? process.platform) === 'darwin'
const run = (deps: KeystoreDeps) => deps.exec ?? defaultExec

/**
 * The secret travels on stdin to `security -i`, never as an argument (arguments show in `ps`).
 * Callers validate the key's charset, so quoting it for security's own command parser is safe.
 */
function keychainAdd(key: string, deps: KeystoreDeps) {
  if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error('key has characters the Keychain route does not accept')
  run(deps)(SECURITY, ['-i'], `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -w "${key}"\n`)
}

/** Stores the key and says where. Keychain on macOS; a 0600 file when that fails or elsewhere. */
export async function saveKey(key: string, deps: KeystoreDeps = {}): Promise<StoredKeySource> {
  if (keychainAvailable(deps)) {
    try {
      keychainAdd(key, deps)
      removeFile(deps)
      return 'keychain'
    } catch {
      // fall through to the file
    }
  }
  const file = keyFile(deps)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, key + '\n', { mode: 0o600 })
  chmodSync(file, 0o600)
  return 'file'
}

export function readStoredKey(deps: KeystoreDeps = {}): { key: string; source: StoredKeySource } | undefined {
  if (keychainAvailable(deps)) {
    try {
      const key = run(deps)(SECURITY, ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w']).trim()
      if (key) return { key, source: 'keychain' }
    } catch {
      // not in the Keychain: try the file
    }
  }
  try {
    const key = readFileSync(keyFile(deps), 'utf8').trim()
    if (key) return { key, source: 'file' }
  } catch {
    // no file
  }
  return undefined
}

function removeFile(deps: KeystoreDeps) {
  rmSync(keyFile(deps), { force: true })
}

export function deleteKey(deps: KeystoreDeps = {}): void {
  if (keychainAvailable(deps)) {
    try {
      run(deps)(SECURITY, ['-i'], `delete-generic-password -s ${SERVICE} -a ${ACCOUNT}\n`)
    } catch {
      // nothing stored there
    }
  }
  removeFile(deps)
}
