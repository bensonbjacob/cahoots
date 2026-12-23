import { describe, expect, it } from 'vitest'
import { buildNeedles, countHits, countHomePaths, maskAllowed, needleForms } from './scan'

describe('needleForms', () => {
  it('adds squashed, reversed and every-separator forms of a two-word name', () => {
    expect(needleForms('Avery Quill').sort()).toEqual(['avery quill', 'avery-quill', 'avery.quill', 'avery_quill', 'averyquill', 'quillavery'])
  })
  it('splits CamelCase folder names into words, so MAPLE_HARBOR style spellings are caught', () => {
    const forms = needleForms('MapleHarbor')
    for (const f of ['mapleharbor', 'maple harbor', 'maple_harbor', 'maple-harbor', 'maple.harbor']) expect(forms).toContain(f)
    expect(countHits('see "MAPLE_HARBOR" and Maple Harbor', buildNeedles([], ['MapleHarbor']))).toBe(2)
  })
  it('splits an acronym prefix from the next word', () => {
    expect(needleForms('HTTPKettle')).toContain('http kettle')
  })
  it('drops strings too short to count', () => {
    expect(needleForms('ab')).toEqual([])
  })
})

describe('buildNeedles', () => {
  it('merges terms and folder names, skipping dotfiles and short folders', () => {
    expect(buildNeedles(['Copperline'], ['.git', 'Tide', 'abc', 'Kestrel-App'])).toEqual([
      'appkestrel',
      'copperline',
      'kestrel app',
      'kestrel-app',
      'kestrel.app',
      'kestrel_app',
      'kestrelapp',
      'tide',
    ])
  })

  it('skips folder names on the allow list, ignoring case, but never private terms', () => {
    expect(buildNeedles(['Copperline'], ['Tide', 'Dashboard'], ['dashboard', 'copperline'])).toEqual([
      'copperline',
      'tide',
    ])
  })
})

describe('countHits', () => {
  it('counts case-insensitive hits, including squashed handles', () => {
    const needles = buildNeedles(['Avery Quill'], [])
    expect(countHits('By Avery Quill (github.com/AveryQuill), not quillavery.', needles)).toBe(3)
  })
  it('counts nothing in clean text', () => {
    expect(countHits('Lighthouse and Fieldnote', buildNeedles(['Avery Quill'], []))).toBe(0)
  })
})

describe('countHomePaths', () => {
  it('counts only the real account', () => {
    const text = '/Users/avery/x and /Users/test/y and /home/avery/z'
    expect(countHomePaths(text, 'avery')).toBe(2)
    expect(countHomePaths(text, 'nobody')).toBe(0)
  })
})

describe('maskAllowed', () => {
  const terms = ['Avery', 'Quill', 'quill.a.avery']
  const needles = buildNeedles(terms, [])
  it('hides an allowed handle that contains private terms, ignoring case', () => {
    const text = 'by quillavery <1+QuillAvery@users.noreply.example.com>'
    expect(countHits(text, needles)).toBe(4)
    expect(countHits(maskAllowed(text, ['quillavery'], terms), needles)).toBe(0)
  })
  it('allows a handle that is only the squashed form of a private term, but still counts the term as written', () => {
    expect(needles).toContain('quillaavery')
    const text = 'handle quillaavery, email quill.a.avery@example.com'
    expect(countHits(maskAllowed(text, ['quillaavery'], terms), needles)).toBeGreaterThan(0)
    expect(countHits(maskAllowed('handle quillaavery', ['quillaavery'], terms), needles)).toBe(0)
  })
  it('still counts the private terms outside the allowed string', () => {
    const text = 'quillavery wrote this; Avery Quill reviewed it'
    expect(countHits(maskAllowed(text, ['quillavery'], terms), needles)).toBe(2)
  })
  it('refuses to allow a private term as written', () => {
    expect(() => maskAllowed('Avery', ['avery'], terms)).toThrow(/private term/)
    expect(() => maskAllowed('Avery', ['  AVERY '], terms)).toThrow(/private term/)
    expect(() => maskAllowed('x', ['Quill.A.Avery'], terms)).toThrow(/private term/)
  })
  it('refuses strings too short to be a handle', () => {
    expect(() => maskAllowed('abc', ['ab'], terms)).toThrow(/too short/)
  })
  it('only lowercases the text when nothing is allowed', () => {
    expect(maskAllowed('Avery', [], terms)).toBe('avery')
  })
})
