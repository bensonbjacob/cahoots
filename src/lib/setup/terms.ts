import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { compilePrivateTerms, parsePrivateTerms } from '@/lib/redact/private-terms'
import { defaultPrivateTermsPath } from '@/lib/redact/private-terms-file'
import { saveSettings } from './settings'

export interface TermsDeps {
  file?: string
  settingsFile?: string
}

/** Cleaned terms, or the parser's reason in plain words (it names an entry number, never a term). */
export function validateTerms(terms: readonly string[]): { ok: true; terms: string[] } | { ok: false; reason: string } {
  const clean = parsePrivateTerms(terms.join('\n'))
  if (clean.length === 0) return { ok: false, reason: 'Add at least one term, starting with your own name.' }
  try {
    compilePrivateTerms(clean)
  } catch (e) {
    return { ok: false, reason: (e as Error).message.replace(/^private terms: /, '') }
  }
  return { ok: true, terms: clean }
}

/** Replaces the terms file (mode 0600) and clears the "nothing to add" choice. */
export function saveTerms(terms: readonly string[], deps: TermsDeps = {}): { count: number } | { error: string } {
  const v = validateTerms(terms)
  if (!v.ok) return { error: v.reason }
  const file = deps.file ?? defaultPrivateTermsPath()
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, v.terms.join('\n') + '\n', { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, file)
  saveSettings({ noPrivateTerms: false }, deps.settingsFile)
  return { count: v.terms.length }
}

/** "I have nothing to add": leaves any existing file alone. */
export function saveNoTerms(deps: TermsDeps = {}): void {
  saveSettings({ noPrivateTerms: true }, deps.settingsFile)
}

export function readTerms(deps: TermsDeps = {}): { state: 'missing' | 'ok' | 'invalid'; count: number; terms: string[] } {
  let text: string
  try {
    text = readFileSync(deps.file ?? defaultPrivateTermsPath(), 'utf8')
  } catch {
    return { state: 'missing', count: 0, terms: [] }
  }
  const terms = parsePrivateTerms(text)
  const v = validateTerms(terms)
  return v.ok ? { state: 'ok', count: terms.length, terms } : { state: 'invalid', count: terms.length, terms }
}
