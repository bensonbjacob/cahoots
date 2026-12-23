import { getPrivateTerms, redact } from './index'
import type { PrivateTerms } from './private-terms'

// Look-alike letters (Cyrillic, Greek, a few Latin variants) mapped to plain latin.
const CONFUSABLES: Record<string, string> = {
  а: 'a', в: 'b', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'l', ј: 'j', ѕ: 's', ԁ: 'd', к: 'k', м: 'm', н: 'h', т: 't', ѡ: 'w', һ: 'h', ӏ: 'l',
  ɡ: 'g', ο: 'o', ν: 'v', ρ: 'p', τ: 't', α: 'a', ε: 'e', ι: 'l', κ: 'k', υ: 'u', χ: 'x', η: 'n', β: 'b', μ: 'u', ω: 'w',
  ı: 'l', ø: 'o', đ: 'd', ł: 'l', ð: 'd', ß: 's',
  '0': 'o', '1': 'l', i: 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's',
}

/** Aggressive fold for the output check only: never use it to rewrite text. */
function fold(s: string): string {
  const base = s
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
  let out = ''
  for (const c of base) out += CONFUSABLES[c] ?? c
  return out.replace(/[^\p{L}\p{N}]/gu, '')
}

const MIN_FOLDED = 4

/**
 * Strict, fail-closed check for text about to be shown or exported: true if any private term
 * appears in any spelling a person could still read as it (separators, spacing, digit swaps,
 * look-alike letters, reversed two-word names). Matches inside longer words on purpose.
 * `terms`: undefined = the process default, null = none.
 */
export function containsPrivateTerm(text: string, terms?: PrivateTerms | null): boolean {
  const t = terms === undefined ? getPrivateTerms() : terms
  if (!t) return false
  const folded = fold(text)
  let needsRedactCheck = false
  for (const term of t.list) {
    const f = fold(term)
    if (f.length < MIN_FOLDED) {
      needsRedactCheck = true
      continue
    }
    if (folded.includes(f)) return true
    const words = term.split(/[\s_-]+/).filter(Boolean)
    if (words.length === 2) {
      const r = fold(words[1]) + fold(words[0])
      if (r.length >= MIN_FOLDED && folded.includes(r)) return true
    }
  }
  return needsRedactCheck && redact(text, { terms: t }).text !== text
}
