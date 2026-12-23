import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkScanRoots, scanDir, scannableText, subfolderNames } from './files'
import { countHits, countHomePaths } from './scan'

let tmp: string
const at = (...p: string[]) => path.join(tmp, ...p)
const write = (rel: string, body: string) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true })
  fs.writeFileSync(at(rel), body)
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-files-'))
})
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('checkScanRoots', () => {
  beforeEach(() => {
    fs.mkdirSync(at('dev'))
    fs.mkdirSync(at('notes'))
    write('file.txt', 'x')
  })
  it('accepts folders that exist', () => {
    expect(checkScanRoots(at('dev'), [at('notes')])).toBeNull()
  })
  it('refuses no notes folders', () => {
    expect(checkScanRoots(at('dev'), [])).toMatch(/No notes folders/)
  })
  it('refuses a missing notes folder, or a file, even when another one exists', () => {
    expect(checkScanRoots(at('dev'), [at('notes'), at('gone')])).toContain(at('gone'))
    expect(checkScanRoots(at('dev'), [at('file.txt')])).toMatch(/not found/)
  })
  it('refuses a missing projects folder', () => {
    expect(checkScanRoots(at('gone'), [at('notes')])).toMatch(/Projects folder not found/)
  })
})

describe('subfolderNames', () => {
  it('lists folders from every root once, ignoring files and nested folders', () => {
    write('a/Tide/deep/x.txt', '')
    write('a/loose.txt', '')
    write('b/Tide/x.txt', '')
    write('b/Kestrel/x.txt', '')
    expect(subfolderNames([at('a'), at('b')]).sort()).toEqual(['Kestrel', 'Tide'])
  })
})

describe('subfolderNames with links', () => {
  it('counts links to folders and dangling links, not links to files', () => {
    write('real/x.txt', '')
    write('loose.txt', '')
    fs.mkdirSync(at('root'))
    fs.symlinkSync(at('real'), at('root', 'Linked'))
    fs.symlinkSync(at('gone'), at('root', 'Dangling'))
    fs.symlinkSync(at('loose.txt'), at('root', 'FileLink'))
    expect(subfolderNames([at('root')]).sort()).toEqual(['Dangling', 'Linked'])
  })
})

describe('scannableText', () => {
  const hits = (bytes: Buffer, needle: string) => countHits(scannableText(bytes), [needle])
  const le = (s: string) => Buffer.from(s, 'utf16le')
  it('leaves text alone', () => {
    expect(scannableText(Buffer.from('a\nbé'))).toBe('a\nbé')
  })
  it('sees a short name on its own between binary bytes', () => {
    expect(hits(Buffer.from('\u0000\u0001Ivo\u0002'), 'ivo')).toBe(1)
  })
  it('reads UTF-16 in both byte orders and alignments, accents included', () => {
    for (const bytes of [le('x Zoë Quill'), le('x Zoë Quill').swap16()]) {
      expect(hits(bytes, 'zoë quill')).toBeGreaterThan(0)
      expect(hits(Buffer.concat([Buffer.from([7]), bytes]), 'zoë quill')).toBeGreaterThan(0)
    }
  })
  it('keeps strings on either side of a NUL apart', () => {
    expect(countHomePaths(scannableText(Buffer.from('/Users/zorblax\u0000next')), 'zorblax')).toBe(1)
  })
})

describe('scanDir', () => {
  const hitsIn = (t: string) => countHits(t, ['zorblax'])
  it('counts hits in file bodies and in paths, without echoing the body', () => {
    write('src/a.txt', 'Zorblax and zorblax')
    write('zorblax/b.txt', 'clean')
    const r = scanDir(tmp, hitsIn)
    expect(r.files).toBe(2)
    expect(r.hits).toBe(4)
    expect(r.report.sort()).toEqual(['path zorblax/b.txt: 1', 'path zorblax: 1', 'src/a.txt: 2'])
  })
  it('counts text inside a binary file and the target of a link', () => {
    write('img.bin', '\u0000\u0001zorblax\u0002')
    fs.symlinkSync('/invented/zorblax', at('link'))
    expect(scanDir(tmp, hitsIn).report.sort()).toEqual(['img.bin: 1', 'link: 1'])
  })
  it('skips .git and node_modules, but not the path of a binary file', () => {
    write('.git/x', 'zorblax')
    write('pkg/node_modules/x', 'zorblax')
    write('img.bin', 'plain\u0000')
    expect(scanDir(tmp, hitsIn)).toEqual({ files: 1, hits: 0, report: [] })
    write('zorblax.bin', '\u0000')
    expect(scanDir(tmp, hitsIn).hits).toBe(1)
  })
})
