import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Detection } from '../projects/detect'
import type { GitCommit } from '../types'
import { buildStats } from './build'

let root: string

function session(id: string, cwd: string, times: string[], entrypoint = 'cli') {
  const lines = times.map((timestamp, i) =>
    JSON.stringify(
      i % 2 === 0
        ? { type: 'user', sessionId: id, timestamp, cwd, entrypoint, origin: { kind: 'human' }, message: { role: 'user', content: 'secret words' } }
        : { type: 'assistant', sessionId: id, timestamp, cwd, entrypoint, message: { model: 'm', content: [{ type: 'text', text: 'reply' }] } },
    ),
  )
  const dir = path.join(root, cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${id}.jsonl`)
  writeFileSync(file, lines.join('\n') + '\n')
  return file
}

const detections: Record<string, Detection | null> = {
  '/h/dev/app': { id: '/h/dev/app', git: true, exists: true },
  '/h/dev/app-wt': { id: '/h/dev/app', git: true, exists: true },
  '/h/dev/side': { id: '/h/dev/side', git: true, exists: true },
  '/h/dev/gone': { id: '/h/dev/gone', git: true, exists: false },
  '/h/notes/plain': { id: '/h/notes/plain', git: false, exists: true },
  '/h/Vault/Apps/App': { id: '/h/Vault/Apps/App', git: false, exists: true },
  '/h/a/foo': { id: '/h/a/foo', git: false, exists: true },
  '/h/b/foo': { id: '/h/b/foo', git: false, exists: true },
  '/h/dev': null,
}

const commit = (repo: string, authorDate: string): GitCommit => ({
  repo,
  hash: `${repo}-${authorDate}`,
  authorDate,
  subject: 'feat: secret subject',
  body: 'secret body',
  filesChanged: 1,
  insertions: 1,
  deletions: 0,
})

const logs: Record<string, GitCommit[]> = {
  '/h/dev/app': [commit('app', '2026-09-01T12:00:00Z'), commit('app', '2026-09-02T07:30:00Z')],
  '/h/dev/side': [commit('side', '2026-09-03T15:00:00Z')],
  '/h/dev/gone': [commit('gone', '2026-09-03T12:00:00Z')],
  '/h/unused': [commit('unused', '2026-09-03T12:00:00Z')],
}

const base = () => ({
  transcriptsRoot: root,
  home: '/h',
  detect: (cwd: string) => detections[cwd] ?? null,
  readGitLog: async (repo: string) => logs[repo] ?? [],
  edits: { notesRoots: ['/h/Vault/Apps'], projects: {} },
  tz: 'America/New_York',
})

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'cahoots-build-'))
  session('s1', '/h/dev/app', ['2026-09-01T10:00:00Z', '2026-09-01T10:05:00Z'])
  session('s2', '/h/dev/app-wt', ['2026-09-02T10:00:00Z', '2026-09-02T10:01:00Z'])
  session('s3', '/h/dev/side', ['2026-09-03T15:00:00Z', '2026-09-03T15:01:00Z'])
  session('s4', '/h/dev/gone', ['2026-09-04T10:00:00Z', '2026-09-04T10:01:00Z'])
  session('s5', '/h/notes/plain', ['2026-09-05T10:00:00Z', '2026-09-05T10:01:00Z'])
  session('s6', '/h/Vault/Apps/App', ['2026-09-06T10:00:00Z', '2026-09-06T10:01:00Z'])
  session('s7', '/h/dev', ['2026-09-07T10:00:00Z', '2026-09-07T10:01:00Z'])
  session('s8', '/h/dev/app', ['2026-09-08T10:00:00Z', '2026-09-08T10:01:00Z'], 'sdk-ts')
  const old = session('old1', '/h/a/foo', ['2026-01-01T18:00:00Z', '2026-01-01T18:01:00Z'])
  utimesSync(old, new Date('2026-01-02T00:00:00Z'), new Date('2026-01-02T00:00:00Z'))
  session('new1', '/h/b/foo', ['2026-09-10T18:00:00Z', '2026-09-10T18:01:00Z'])
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('buildStats', () => {
  it('builds the catalog from detected folders, before edits', async () => {
    const { catalog } = await buildStats(base())
    expect(catalog.filter((c) => !c.id.startsWith('/h/a/') && !c.id.startsWith('/h/b/'))).toEqual([
      { id: '/h/dev/app', folderName: 'app', sessions: 3, commits: 2, lastActive: '2026-09-06T10:01:00.000Z', git: true, exists: true },
      { id: '/h/dev/side', folderName: 'side', sessions: 1, commits: 1, lastActive: '2026-09-03T15:01:00.000Z', git: true, exists: true },
      { id: '/h/dev/gone', folderName: 'gone', sessions: 1, commits: 0, lastActive: '2026-09-04T10:01:00.000Z', git: true, exists: false },
      { id: '/h/notes/plain', folderName: 'plain', sessions: 1, commits: 0, lastActive: '2026-09-05T10:01:00.000Z', git: false, exists: true },
    ])
  })

  it('counts commits only from detected repos that exist, and never keeps text', async () => {
    const { stats } = await buildStats(base())
    expect(stats.totals).toMatchObject({ sessions: 9, commits: 3, automatedSessions: 1, projects: 6 })
    expect(stats.projects.map((p) => [p.project, p.sessions, p.commits])).toEqual([
      ['app', 3, 2],
      ['side', 1, 1],
      ['foo', 1, 0],
      ['foo 2', 1, 0],
      ['gone', 1, 0],
      ['plain', 1, 0],
    ])
    expect(JSON.stringify(stats)).not.toContain('secret')
  })

  it('applies renames, merges and hides everywhere in the stats', async () => {
    const { stats, catalog } = await buildStats({
      ...base(),
      edits: {
        notesRoots: ['/h/Vault/Apps'],
        projects: {
          '/h/dev/app': { name: 'App Prime' },
          '/h/notes/plain': { mergeInto: '/h/dev/app' },
          '/h/dev/gone': { hidden: true },
        },
      },
    })
    expect(catalog).toHaveLength(6)
    expect(stats.projects.map((p) => [p.project, p.sessions, p.commits])).toEqual([
      ['App Prime', 4, 2],
      ['side', 1, 1],
      ['foo', 1, 0],
      ['foo 2', 1, 0],
    ])
    expect(stats.totals.sessions).toBe(8)
    expect(stats.latestNight).toMatchObject({ project: 'App Prime', source: 'commit' })
    expect(stats.longestSession?.project).toBe('App Prime')
  })

  it('renames the commit repo so a renamed repo with only commits lands right', async () => {
    const { stats } = await buildStats({ ...base(), edits: { notesRoots: ['/h/Vault/Apps'], projects: { '/h/dev/side': { name: 'Side B' } } } })
    expect(stats.projects.find((p) => p.project === 'Side B')).toMatchObject({ sessions: 1, commits: 1 })
    expect(stats.projects.some((p) => p.project === 'side')).toBe(false)
  })

  it('filters to one project by display name', async () => {
    const { stats } = await buildStats({ ...base(), project: 'app prime', edits: { notesRoots: ['/h/Vault/Apps'], projects: { '/h/dev/app': { name: 'App Prime' } } } })
    expect(stats.projects.map((p) => p.project)).toEqual(['App Prime'])
    expect(stats.totals.commits).toBe(2)
  })

  it('keeps a vault project of its own when no folder matches', async () => {
    const { catalog } = await buildStats({
      ...base(),
      detect: (cwd) => (cwd === '/h/dev/app' || cwd === '/h/dev/app-wt' ? null : (detections[cwd] ?? null)),
    })
    expect(catalog.map((c) => c.id)).toContain('/h/Vault/Apps/App')
  })

  it('numbers same-named folders as ingest does even when one has only sessions before since', async () => {
    const since = '2026-06-01'
    const { stats, catalog } = await buildStats({ ...base(), since })
    const old = catalog.find((c) => c.id === '/h/a/foo')
    expect(old).toMatchObject({ sessions: 0, commits: 0, lastActive: null })
    expect(stats.projects.map((p) => p.project)).toContain('foo 2')
    expect(stats.projects.map((p) => p.project)).not.toContain('foo')
    const renamed = await buildStats({ ...base(), since, edits: { notesRoots: ['/h/Vault/Apps'], projects: { '/h/b/foo': { name: 'Bee' } } } })
    expect(renamed.stats.projects.map((p) => p.project)).toContain('Bee')
  })

  it('skips a transcript that cannot be read, counts it, and keeps the rest', async () => {
    const bad = session('bad1', '/h/dev/side', ['2026-09-03T16:00:00Z', '2026-09-03T16:01:00Z'])
    chmodSync(bad, 0o000)
    try {
      const { stats, unreadable } = await buildStats(base())
      expect(unreadable).toBe(1)
      expect(stats.projects.find((p) => p.project === 'side')?.sessions).toBe(1)
      expect(stats.totals.sessions).toBe(9)
    } finally {
      chmodSync(bad, 0o600)
      rmSync(bad)
    }
    expect((await buildStats(base())).unreadable).toBe(0)
  })

  it('counts repos whose git log failed instead of silently reporting 0 commits', async () => {
    const { gitFailed } = await buildStats({
      ...base(),
      readGitLog: async (repo: string) => {
        if (repo === '/h/dev/side') throw new Error('dubious ownership')
        return logs[repo] ?? []
      },
    })
    expect(gitFailed).toEqual(['side'])
    expect((await buildStats(base())).gitFailed).toEqual([])
  })

  it('rejects a bad since', async () => {
    await expect(buildStats({ ...base(), since: 'nope' })).rejects.toThrow('Invalid since')
  })
})
