// The user's own name, family, city, employer or street: things no regex can
// know. Loaded from a local, gitignored file and matched last, so emails and
// other structured PII are already whole placeholders by then.

export interface PrivateTerms {
  readonly re: RegExp
  readonly size: number
  /** The cleaned source terms, for the strict output check. */
  readonly list: readonly string[]
}

const normalise = (t: string) => t.trim().replace(/\s+/g, ' ')
const ZW = '[\\u200B-\\u200D\\uFEFF]*'
// Multi-word terms also match squashed (`averyquill`) or dotted (`avery.quill`).
const JOIN = '[\\s_.\\-\\u200B-\\u200D\\uFEFF]*'
/** Letters joined by optional zero-width chars; accented letters match composed (NFC) or decomposed (NFD, as macOS paths). */
const wordPattern = (w: string) =>
  Array.from(w.normalize('NFC'))
    .map((c) => {
      const d = c.normalize('NFD')
      return d === c ? escape(c) : `(?:${escape(c)}|${d})`
    })
    .join(ZW)
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')

/** One term per line; `#` comments, blank lines and duplicates are dropped. Validation is in `compilePrivateTerms`. */
export function parsePrivateTerms(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const term = normalise(raw)
    if (term === '' || term.startsWith('#')) continue
    const key = term.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(term)
  }
  return out
}

/**
 * Compile once; pass the result to `redact(text, { terms })` or `setPrivateTerms`.
 * Fails closed: throws if there are no terms or any term is unusable, rather
 * than silently redacting less. Errors give the entry number, never the term.
 */
export function compilePrivateTerms(terms: readonly string[]): PrivateTerms {
  const clean = parsePrivateTerms(terms.join('\n'))
  if (clean.length === 0) throw new Error('private terms: no usable terms')
  const parts = clean.map((t, i) => {
    const words = t.normalize('NFC').split(/[\s_-]+/).filter(Boolean)
    // "redacted" would match inside our own placeholders.
    if (t.replace(/[^\p{L}\p{N}]/gu, '').length < 2 || words.length === 0 || /^redacted$/i.test(t)) {
      throw new Error(`private terms: entry ${i + 1} is unusable (needs two or more letters or digits, and must not be the placeholder word)`)
    }
    const pats = words.map(wordPattern)
    let p = pats.join(JOIN)
    // Handles like `quillavery` or `quillxavery`: reversed order, at most one middle letter.
    if (pats.length === 2) p += `|${pats[1]}${JOIN}(?:\\p{L}${JOIN})?${pats[0]}`
    return `(?:${p})`
  })
  const alts = parts.sort((a, b) => b.length - a.length)
  // Underscore and hyphen count as boundaries so `jane_notes` and `jane-site` match. Combining
  // marks count as word characters so a term never matches half of an accented letter.
  const WORD = '[\\p{L}\\p{N}\\p{M}]'
  // `(?:e?s)?`: plurals. Possessives already work since `'` is a boundary.
  const re = new RegExp(
    `(?<!\\[REDACTED:[a-z_]{0,30})(?<!${WORD})(?:${alts.join('|')})(?:e?s)?(?!${WORD})`,
    'giu',
  )
  return { re, size: clean.length, list: clean }
}
