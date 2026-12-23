import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listRepos, parseGitLog, readGitLog } from './git'

let root: string
let repo: string

function git(args: string[], date?: string) {
  execFileSync('git', args, {
    cwd: repo,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}),
    },
  })
}

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'cahoots-git-'))
  repo = path.join(root, 'Widget')
  mkdirSync(repo)
  mkdirSync(path.join(root, 'NotARepo'))
  writeFileSync(path.join(root, 'file.txt'), 'x')
  git(['init', '-q'])
  writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\nthree\n')
  writeFileSync(path.join(repo, 'b.bin'), Buffer.from([0, 1, 2, 0, 255]))
  git(['add', '.'])
  git(['commit', '-q', '-m', 'feat: first commit'], '2026-09-01T23:30:00-04:00')
  writeFileSync(path.join(repo, 'a.txt'), 'one\nTWO\n')
  git(['add', '.'])
  git(
    ['commit', '-q', '-m', 'fix: second | tricky subject', '-m', 'Body line 1\n\nBody line 2'],
    '2026-09-03T01:15:00-04:00',
  )
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('readGitLog', () => {
  it('parses commits newest first with numstat totals', async () => {
    const commits = await readGitLog(repo)
    expect(commits).toHaveLength(2)
    const [second, first] = commits
    expect(first).toMatchObject({
      repo: 'Widget',
      authorDate: '2026-09-01T23:30:00-04:00',
      subject: 'feat: first commit',
      body: '',
      filesChanged: 2,
      insertions: 3,
      deletions: 0,
    })
    expect(first.hash).toMatch(/^[0-9a-f]{40}$/)
    expect(second).toMatchObject({
      authorDate: '2026-09-03T01:15:00-04:00',
      subject: 'fix: second | tricky subject',
      body: 'Body line 1\n\nBody line 2',
      filesChanged: 1,
      insertions: 1,
      deletions: 2,
    })
  })

  it('skips numstat on request: same commits, zero counts', async () => {
    const full = await readGitLog(repo)
    const lean = await readGitLog(repo, { numstat: false })
    expect(lean.map((c) => ({ ...c, filesChanged: 0, insertions: 0, deletions: 0 }))).toEqual(
      full.map((c) => ({ ...c, filesChanged: 0, insertions: 0, deletions: 0 })),
    )
    expect(lean.every((c) => c.filesChanged === 0 && c.insertions === 0 && c.deletions === 0)).toBe(true)
  })

  it('skips subject and body on request: same hashes and dates, empty text', async () => {
    const full = await readGitLog(repo, { numstat: false })
    const bare = await readGitLog(repo, { numstat: false, messages: false })
    expect(bare).toEqual(full.map((c) => ({ ...c, subject: '', body: '' })))
    expect(bare.length).toBeGreaterThan(0)
  })

  it('honours since', async () => {
    const commits = await readGitLog(repo, { since: '2026-09-02T00:00:00-04:00' })
    expect(commits.map((c) => c.subject)).toEqual(['fix: second | tricky subject'])
  })

  it('reads bare dates as whole local days, whatever the time is now', async () => {
    const days = path.join(root, 'Days')
    mkdirSync(days)
    const run = (args: string[], date?: string) =>
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
        cwd: days,
        env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) },
      })
    run(['init', '-q'])
    // No offset: git reads these as local time, like the dates a user types.
    for (const at of ['2026-09-04T23:59:30', '2026-09-05T00:00:30', '2026-09-05T23:59:30', '2026-09-06T00:00:30'])
      run(['commit', '-q', '--allow-empty', '-m', at], at)
    const subjects = async (range: { since?: string; until?: string }) =>
      (await readGitLog(days, range)).map((c) => c.subject).reverse()
    expect(await subjects({ since: '2026-09-05' })).toEqual(['2026-09-05T00:00:30', '2026-09-05T23:59:30', '2026-09-06T00:00:30'])
    expect(await subjects({ until: '2026-09-05' })).toEqual(['2026-09-04T23:59:30', '2026-09-05T00:00:30', '2026-09-05T23:59:30'])
    rmSync(days, { recursive: true })
  })

  it('returns [] for a repo with no commits', async () => {
    const empty = path.join(root, 'Empty')
    mkdirSync(empty)
    execFileSync('git', ['init', '-q'], { cwd: empty })
    expect(await readGitLog(empty)).toEqual([])
    rmSync(empty, { recursive: true })
  })
})

describe('parseGitLog', () => {
  it('parses records that have no numstat lines', () => {
    const out = '\x1eabc\x1f2026-09-01T00:00:00Z\x1fsubj\x1fbody\x1f\n\x1edef\x1f2026-09-02T00:00:00Z\x1fs2\x1f\x1f\n'
    expect(parseGitLog(out, 'X')).toMatchObject([
      { hash: 'abc', subject: 'subj', body: 'body', filesChanged: 0, insertions: 0, deletions: 0 },
      { hash: 'def', subject: 's2', body: '', filesChanged: 0 },
    ])
  })

  it('handles empty output', () => {
    expect(parseGitLog('', 'X')).toEqual([])
  })
})

describe('listRepos', () => {
  it('returns only direct subdirectories that contain .git', async () => {
    expect(await listRepos(root)).toEqual([repo])
  })

  it('returns [] for a missing root', async () => {
    expect(await listRepos(path.join(root, 'missing'))).toEqual([])
  })
})
