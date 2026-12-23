import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../../..')
const TERM = 'zorblax quuxington'
const MARKER = 'zorblaxquuxington'

let tmp: string
let cwd: string
let dev: string
let notes: string

function git(repo: string, ...args: string[]) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' })
}

function makeRepo(name: string): string {
  const repo = path.join(tmp, name)
  fs.mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.name', 'Test Person')
  git(repo, 'config', 'user.email', 'test@example.invalid')
  git(repo, 'config', 'commit.gpgsign', 'false')
  return repo
}

function commit(repo: string, msg: string) {
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', msg)
  return git(repo, 'rev-parse', '--short=7', 'HEAD').trim()
}

function scan(repo: string, { from = cwd, roots = ['--notes', notes] }: { from?: string; roots?: string[] } = {}) {
  const r = spawnSync(
    path.join(root, 'node_modules/.bin/tsx'),
    ['--tsconfig', path.join(root, 'tsconfig.json'), path.join(root, 'scripts/publish-scan.mts'), '--repo', repo, '--developer', dev, ...roots],
    { cwd: from, encoding: 'utf8' },
  )
  return { code: r.status, out: r.stdout + r.stderr }
}

describe('scripts/publish-scan.mts end to end', () => {
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-scan-e2e-'))
    cwd = path.join(tmp, 'cwd')
    dev = path.join(tmp, 'dev')
    fs.mkdirSync(path.join(cwd, 'data'), { recursive: true })
    notes = path.join(tmp, 'notes')
    fs.mkdirSync(dev)
    fs.mkdirSync(notes)
    fs.writeFileSync(path.join(cwd, 'data', 'private-terms.txt'), `${TERM}\n`, { mode: 0o600 })
  })

  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('finds a term that only survives in history, by commit and file, without echoing it', () => {
    const repo = makeRepo('leaky')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'hello\n')
    commit(repo, 'first')
    fs.writeFileSync(path.join(repo, 'secret.txt'), `contact ${TERM} today\n`)
    const leaky = commit(repo, 'add notes')
    fs.rmSync(path.join(repo, 'secret.txt'))
    commit(repo, 'remove notes')
    fs.writeFileSync(path.join(repo, 'b.txt'), 'clean\n')
    commit(repo, 'clean change')

    const { code, out } = scan(repo)
    expect(code).toBe(1)
    expect(out).toContain(`${leaky} secret.txt: 1`)
    expect(out).toMatch(/4 commits, \d+ distinct files scanned, 1 hits/)
    expect(out.toLowerCase()).not.toContain('zorblax')
    expect(out.toLowerCase()).not.toContain('quuxington')
    expect(out.toLowerCase()).not.toContain(MARKER)
  }, 60_000)

  it('finds a term inside a committed binary file', () => {
    const repo = makeRepo('binary')
    fs.writeFileSync(path.join(repo, 'img.bin'), `\u0000\u0001${TERM}\u0002`)
    const short = commit(repo, 'first')
    const { code, out } = scan(repo)
    expect(code).toBe(1)
    expect(out).toContain(`${short} img.bin: 1`)
  }, 60_000)

  it('exits 0 for a repo with no hits', () => {
    const repo = makeRepo('clean')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'hello\n')
    commit(repo, 'first')
    fs.writeFileSync(path.join(repo, 'b.txt'), 'more\n')
    commit(repo, 'second')

    const { code, out } = scan(repo)
    expect(out).toMatch(/2 commits, 2 distinct files scanned, 0 hits/)
    expect(code).toBe(0)
  }, 60_000)

  it('refuses to scan without a terms file', () => {
    const repo = makeRepo('noterms')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'x\n')
    commit(repo, 'first')
    const empty = path.join(tmp, 'empty')
    fs.mkdirSync(empty)
    const { code, out } = scan(repo, { from: empty })
    expect(code).toBe(1)
    expect(out).toContain('private-terms')
  }, 60_000)

  it('exits 2 with no notes folders, or a missing one', () => {
    const repo = makeRepo('nonotes')
    expect(scan(repo, { roots: [] }).code).toBe(2)
    expect(scan(repo, { roots: ['--notes', path.join(tmp, 'gone')] }).code).toBe(2)
  }, 60_000)
})
