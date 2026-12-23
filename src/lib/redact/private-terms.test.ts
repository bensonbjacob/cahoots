import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { assertClean, compilePrivateTerms, parsePrivateTerms, redact, setPrivateTerms } from './index'
import { loadPrivateTerms, requirePrivateTerms } from './private-terms-file'

// Fictional names only.
const TERMS = compilePrivateTerms(['Avery Quill', 'Avery', 'Bramblefold', 'Quillcorp', 'St. Ives', 'Ann'])
const P = '[REDACTED:private]'

afterEach(() => setPrivateTerms(null))

describe('parsePrivateTerms', () => {
  it('reads one term per line, skipping comments, blanks and duplicates', () => {
    const text = '# my terms\n\nAvery Quill\n  Bramblefold  \n# Quillcorp\navery quill\r\nSt. Ives\n'
    expect(parsePrivateTerms(text)).toEqual(['Avery Quill', 'Bramblefold', 'St. Ives'])
  })
})

describe('compilePrivateTerms fails closed', () => {
  it('throws on an empty list instead of silently disabling terms', () => {
    expect(() => compilePrivateTerms([])).toThrow(/no usable/)
    expect(() => compilePrivateTerms(['# only a comment', ' '])).toThrow(/no usable/)
  })

  it('throws on unusable entries without echoing them', () => {
    for (const bad of ['x', '---', '__', 'redacted']) {
      let msg = ''
      try {
        compilePrivateTerms(['Avery', bad])
      } catch (e) {
        msg = String((e as Error).message)
      }
      expect(msg, bad).toMatch(/entry 2/)
      if (bad.length > 2) expect(msg).not.toContain(bad)
    }
  })

  it('setPrivateTerms([]) throws and keeps the earlier terms', () => {
    setPrivateTerms(['Avery'])
    expect(() => setPrivateTerms([])).toThrow()
    expect(redact('hi Avery').text).toBe(`hi ${P}`)
  })

  it('an undefined terms option falls back to the default instead of disabling it', () => {
    setPrivateTerms(['Avery'])
    expect(redact('hi Avery', { terms: undefined }).text).toBe(`hi ${P}`)
    expect(redact('hi Avery', {}).text).toBe(`hi ${P}`)
  })
})

describe('redact with private terms', () => {
  it('matches case-insensitively on word boundaries', () => {
    const { text, counts } = redact('avery moved to BRAMBLEFOLD with Avery', { terms: TERMS })
    expect(text).toBe(`${P} moved to ${P} with ${P}`)
    expect(counts).toEqual({ private: 3 })
  })

  it('does not match inside other words', () => {
    const input = 'Annual planning for Averyl in Bramblefolded hills'
    expect(redact(input, { terms: TERMS }).text).toBe(input)
  })

  it('prefers the longest term and allows flexible separators', () => {
    expect(redact('Avery Quill said hi', { terms: TERMS }).text).toBe(`${P} said hi`)
    expect(redact('avery  quill and avery_quill and avery-quill', { terms: TERMS }).counts).toEqual({ private: 3 })
  })

  it('handles possessives', () => {
    expect(redact("Avery's laptop and Avery’s phone", { terms: TERMS }).text).toBe(`${P}'s laptop and ${P}’s phone`)
  })

  it('redacts terms inside paths, snake_case and repo names', () => {
    const text = redact('/Users/avery/Developer/quillcorp-site and avery_notes.md', { terms: TERMS }).text
    expect(text).toBe(`/Users/${P}/Developer/${P}-site and ${P}_notes.md`)
  })

  it('keeps emails containing a term fully redacted', () => {
    const { text } = redact('mail avery.quill@quillcorp.example now', { terms: TERMS })
    expect(text).toBe('mail [REDACTED:email] now')
  })

  it('escapes regex characters in terms', () => {
    expect(redact('lunch in St. Ives today; Stx Ives is fine', { terms: TERMS }).text).toBe(
      `lunch in ${P} today; Stx Ives is fine`,
    )
  })

  it('never edits placeholders, even for terms like "email" or "private"', () => {
    const terms = compilePrivateTerms(['email', 'private', 'secret'])
    const first = redact('my email is a@example.com and API_KEY=abc123', { terms })
    expect(first.text).toBe(`my ${P} is [REDACTED:email] and API_KEY=[REDACTED:secret]`)
    const second = redact(first.text, { terms })
    expect(second.text).toBe(first.text)
    expect(second.counts).toEqual({})
  })

  it('uses the module default set by setPrivateTerms, and an explicit null disables it', () => {
    expect(redact('hi Avery').text).toBe('hi Avery')
    setPrivateTerms(['Avery'])
    expect(redact('hi Avery').text).toBe(`hi ${P}`)
    expect(redact('hi Avery', { terms: null }).text).toBe('hi Avery')
  })

  it('assertClean honours terms without echoing them', () => {
    expect(() => assertClean('from Bramblefold')).not.toThrow()
    setPrivateTerms(TERMS)
    expect(() => assertClean('from Bramblefold')).toThrow(/private/)
    try {
      assertClean('from Bramblefold')
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('Bramblefold')
    }
    expect(() => assertClean(redact('from Bramblefold').text)).not.toThrow()
  })

  it('redacts 5 MB in under 2 s with 50 terms loaded', () => {
    const names = Array.from({ length: 50 }, (_, i) => `Zephyrin${String.fromCharCode(97 + (i % 26))}${i} Marlowe`)
    const terms = compilePrivateTerms(names)
    const block = [
      'const result = await fetch(`https://api.example.com/v1/items?page=${page}`)',
      '2026-10-13T22:15:03.123Z commit 4944699c1f0d8a2b3e5f60718293a4b5c6d7e8f9',
      'contact jane@example.com or 555-555-5555 about Zephyrina0 Marlowe',
      'a'.repeat(300) + ' ' + 'x_y-z.'.repeat(50),
      'The quick brown fox jumps over 13 lazy dogs at 123 Main St.',
    ].join('\n')
    let big = ''
    while (big.length < 5 * 1024 * 1024) big += block + '\n'
    const t0 = performance.now()
    const { counts } = redact(big, { terms })
    expect(performance.now() - t0).toBeLessThan(2000)
    expect(counts.private).toBeGreaterThan(1000)
  })
})

describe('evasive forms of a term', () => {
  const t = compilePrivateTerms(['Avery Quill', 'Copperline'])
  const r = (x: string) => redact(x, { terms: t })

  it('matches squashed, dotted, underscored and reversed handles', () => {
    for (const f of ['averyquill', 'AveryQuill', 'avery.quill', 'avery_quill', 'quillavery', 'quillaavery', 'Quill A. Avery']) {
      expect(r(`hi ${f} there`).text, f).toBe(`hi ${P} there`)
    }
  })

  it('matches plurals and possessives of a single-word term', () => {
    expect(r('the Copperlines and Copperline’s').text).toBe(`the ${P} and ${P}’s`)
    expect(r('Copperlinex').text).toBe('Copperlinex')
  })

  it('matches NFD text (macOS paths) and zero-width-padded text', () => {
    const e = compilePrivateTerms(['René Quill'])
    expect(redact('/Users/rene\u0301quill/x', { terms: e }).text).toBe(`/Users/${P}/x`)
    expect(redact('Rene\u0301 is here', { terms: compilePrivateTerms(['René']) }).text).toBe(`${P} is here`)
    expect(redact('Rene is here', { terms: compilePrivateTerms(['René']) }).text).toBe('Rene is here')
    expect(r('Cop\u200Bper\u200Dline').text).toBe(P)
    expect(r('Ave\uFEFFry Quill').text).toBe(P)
  })

  it('stays linear on adversarial input with many terms', () => {
    const names = Array.from({ length: 40 }, (_, i) => `Name${i}x Surname${i}`)
    const terms = compilePrivateTerms([...names, 'Avery Quill'])
    const inputs = [
      'avery' + ' '.repeat(200_000),
      'avery '.repeat(33_000),
      'quill' + '_.-'.repeat(66_000),
      'a'.repeat(200_000),
      'quill a '.repeat(25_000),
      'avery\u200B'.repeat(30_000),
    ]
    for (const input of inputs) {
      const t0 = performance.now()
      redact(input, { terms })
      expect(performance.now() - t0).toBeLessThan(200)
    }
  })
})

describe('private terms file', () => {
  const tmp = path.join(os.tmpdir(), `cahoots-private-terms-${process.pid}-${Date.now()}.txt`)
  afterEach(() => fs.rmSync(tmp, { force: true }))

  it('loads terms from a file', () => {
    fs.writeFileSync(tmp, '# test\nAvery\n\nBramblefold\n')
    expect(loadPrivateTerms(tmp)).toEqual(['Avery', 'Bramblefold'])
  })

  afterEach(() => fs.rmSync(tmp + '.d', { recursive: true, force: true }))

  it('requirePrivateTerms sets the default terms, which assertClean honours', () => {
    fs.writeFileSync(tmp, 'Bramblefold\n')
    expect(requirePrivateTerms(tmp)).toBe(1)
    expect(redact('Bramblefold').text).toBe(P)
    expect(() => assertClean('from Bramblefold')).toThrow(/private/)
  })

  it('requirePrivateTerms throws on a missing file, naming the path only', () => {
    expect(() => requirePrivateTerms(tmp)).toThrow(tmp)
    expect(() => requirePrivateTerms(tmp)).toThrow(/not found/)
  })

  it('requirePrivateTerms throws on a directory or a file with no usable terms', () => {
    fs.mkdirSync(tmp + '.d')
    expect(() => requirePrivateTerms(tmp + '.d')).toThrow(/not a file/)
    fs.writeFileSync(tmp, '# nothing yet\n\n')
    expect(() => requirePrivateTerms(tmp)).toThrow(/no usable/)
    fs.writeFileSync(tmp, 'Bramblefold\nx\n')
    let msg = ''
    try {
      requirePrivateTerms(tmp)
    } catch (e) {
      msg = String((e as Error).message)
    }
    expect(msg).toMatch(/entry 2/)
    expect(msg).not.toContain('Bramblefold')
  })

  it('requirePrivateTerms throws on an unreadable file', () => {
    fs.writeFileSync(tmp, 'Bramblefold\n')
    fs.chmodSync(tmp, 0o000)
    expect(() => requirePrivateTerms(tmp)).toThrow(/cannot read/)
  })

  it('allowMissing tolerates only a missing file and leaves earlier terms alone', () => {
    setPrivateTerms(['Avery'])
    expect(requirePrivateTerms(tmp, { allowMissing: true })).toBe(0)
    expect(redact('Avery').text).toBe(P)
    fs.writeFileSync(tmp, '# empty\n')
    expect(() => requirePrivateTerms(tmp, { allowMissing: true })).toThrow(/no usable/)
  })

  it('failures leave earlier terms in place', () => {
    setPrivateTerms(['Avery'])
    fs.writeFileSync(tmp, '---\n')
    expect(() => requirePrivateTerms(tmp)).toThrow()
    expect(redact('Avery').text).toBe(P)
  })

  it('ships a parseable example file', () => {
    const example = fileURLToPath(new URL('private-terms.example.txt', import.meta.url))
    expect(loadPrivateTerms(example).length).toBeGreaterThanOrEqual(3)
  })
})
