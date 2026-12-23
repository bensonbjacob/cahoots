import type { RedactionResult } from '@/lib/types'
import { compilePrivateTerms, type PrivateTerms } from './private-terms'
import { placeholder, RULES } from './rules'

export { containsPrivateTerm } from './strict'
export { compilePrivateTerms, parsePrivateTerms, type PrivateTerms } from './private-terms'

export interface RedactOptions {
  /** Overrides the default set by `setPrivateTerms`; `null` disables private terms. */
  terms?: PrivateTerms | null
}

let defaultTerms: PrivateTerms | null = null

const PLACEHOLDER_RE = /\[REDACTED:[a-z_]+\]/g

/**
 * Set the process-wide private terms used when `redact` gets no `terms` option.
 * Throws on an empty or unusable list and keeps the previous terms; only an
 * explicit `null` clears them.
 */
export function setPrivateTerms(terms: readonly string[] | PrivateTerms | null): void {
  defaultTerms = terms === null ? null : 're' in terms ? terms : compilePrivateTerms(terms)
}

export function getPrivateTerms(): PrivateTerms | null {
  return defaultTerms
}

export function hasPrivateTerms(): boolean {
  return defaultTerms !== null
}

/**
 * Privacy gate: nothing unredacted may be embedded, stored or sent to an API.
 * Idempotent: redacting already-redacted text changes nothing.
 */
export function redact(text: string, opts?: RedactOptions): RedactionResult {
  const counts: Record<string, number> = {}
  let out = text
  for (const rule of RULES) {
    rule.re.lastIndex = 0
    out = out.replace(rule.re, (match: string, ...rest: unknown[]) => {
      const g = [match, ...(rest.slice(0, rest.findIndex((x) => typeof x === 'number')) as string[])]
      const secret = rule.secret ? rule.secret(g) : match
      // A value made only of earlier placeholders is already safe; anything
      // else around a placeholder is still secret and gets redacted whole.
      const visible = secret.replace(PLACEHOLDER_RE, '')
      if (!visible.replace(/["'`\\\s]/g, '')) return match
      if (rule.accept && !rule.accept(visible, g)) return match
      const pre = rule.prefix ? rule.prefix(g) : ''
      const post = rule.suffix ? rule.suffix(g) : ''
      const quote = /^["'`]/.test(secret) && secret.length >= 2 ? secret[0] : ''
      if (quote && secret.length === 2) return match
      counts[rule.category] = (counts[rule.category] ?? 0) + 1
      return pre + quote + placeholder(rule.category) + quote + post
    })
  }
  // `opts` may be an array index when used as `texts.forEach(assertClean)`.
  const terms = opts && typeof opts === 'object' && opts.terms !== undefined ? opts.terms : defaultTerms
  if (terms) {
    terms.re.lastIndex = 0
    out = out.replace(terms.re, () => {
      counts.private = (counts.private ?? 0) + 1
      return placeholder('private')
    })
  }
  return { text: out, counts }
}

/**
 * Last-chance guard before embedding. The error names categories only, never the matched text.
 * Honours the default private terms; single-argument so it stays safe as a `forEach` callback.
 */
export function assertClean(text: string): void {
  const { counts } = redact(text)
  const found = Object.keys(counts)
  if (found.length > 0) {
    throw new Error(`assertClean: unredacted content found (${found.join(', ')})`)
  }
}
