import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertClean, setPrivateTerms } from '@/lib/redact'
import type { EmbeddingProvider } from '@/lib/embed'
import { createTestDb, resetTestDb, supabaseOverPglite } from '@/test/pglite-db'
import { nameMapFor, type ProjectEdits } from '@/lib/projects/catalog'
import { readGitLog } from '@/lib/ingest/git'
import type { GitCommit } from '@/lib/types'
import { ingestProject, loadIngestSources, parseIngestArgs, planProjects, prefetchGitLogs, runIngestCli, UsageError } from './ingest'

// Same id and dims as the local model, so rows hit the bge-small HNSW index and its vector(384) cast.
const MODEL = 'local:Xenova/bge-small-en-v1.5'

/** Deterministic unit vectors from a hash of the text. Never called with unredacted text. */
function fakeEmbedder(): EmbeddingProvider & { calls: string[][] } {
  const vec = (text: string) => {
    const v = Array.from({ length: 384 }, (_, i) => createHash('sha256').update(`${i}:${text}`).digest().readInt16BE(0))
    const norm = Math.hypot(...v)
    return v.map((x) => x / norm)
  }
  const calls: string[][] = []
  return {
    id: MODEL,
    dims: 384,
    calls,
    async embedDocuments(texts) {
      texts.forEach(assertClean)
      calls.push(texts)
      return texts.map(vec)
    },
    async embedQuery(text) {
      assertClean(text)
      return vec(text)
    },
  }
}

const PRIVATE_TERM = 'Zorblax'

function line(rec: Record<string, unknown>) {
  return JSON.stringify(rec)
}

function prompt(cwd: string, sessionId: string, timestamp: string, text: string) {
  return line({
    type: 'user', sessionId, timestamp, cwd, isSidechain: false, entrypoint: 'cli',
    origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: text },
  })
}

function reply(cwd: string, sessionId: string, timestamp: string, text: string) {
  return line({
    type: 'assistant', sessionId, timestamp, cwd, isSidechain: false, entrypoint: 'cli',
    message: { role: 'assistant', model: 'fake-model', content: [{ type: 'text', text }] },
  })
}

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
}

function git(cwd: string, args: string[], date?: string) {
  execFileSync('git', args, { cwd, env: date ? { ...GIT_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : GIT_ENV, stdio: 'ignore' })
}

interface Fixture {
  root: string
  repo: string
  transcripts: string
  vault: string
  terms: string
  notesDir: string
}

/** Fake corpus for one project, Widget: three sessions, two commits, two vault notes. */
function makeFixture(): Fixture {
  // Real path: git reports /private/var/..., the detector must see the same spelling.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cahoots-ingest-')))
  const developer = path.join(root, 'Developer')
  const transcripts = path.join(root, 'projects')
  const vault = path.join(root, 'Software')
  const terms = path.join(root, 'private-terms.txt')
  fs.writeFileSync(terms, `${PRIVATE_TERM}\n`)

  const repo = path.join(developer, 'Widget')
  fs.mkdirSync(repo, { recursive: true })
  git(repo, ['init', '-q', '-b', 'main'])
  fs.writeFileSync(path.join(repo, 'README.md'), 'Widget\n')
  git(repo, ['add', '.'])
  git(repo, ['commit', '-q', '-m', 'feat: first widget'], '2026-09-01T09:00:00-04:00')
  fs.writeFileSync(path.join(repo, 'widget.ts'), 'export const widget = 1\n')
  git(repo, ['add', '.'])
  git(repo, ['commit', '-q', '-m', 'fix: widget spins the right way'], '2026-09-03T12:00:00-04:00')

  const sessions = path.join(transcripts, '-Users-test-Developer-Widget')
  fs.mkdirSync(sessions, { recursive: true })
  fs.writeFileSync(
    path.join(sessions, 'alpha.jsonl'),
    [
      line({ type: 'ai-title', aiTitle: 'Set up the widget', sessionId: 'sess-alpha' }),
      prompt(repo, 'sess-alpha', '2026-09-01T10:00:00.000Z', `Scaffold the widget for ${PRIVATE_TERM}.`),
      reply(repo, 'sess-alpha', '2026-09-01T10:00:05.000Z', 'Scaffolded the widget.'),
    ].join('\n'),
  )
  // Long enough to span several chunks.
  const para = (n: number) => `Step ${n}: tune the widget gears so the spin stays smooth under load. `.repeat(8)
  fs.writeFileSync(
    path.join(sessions, 'beta.jsonl'),
    [1, 2, 3, 4]
      .flatMap((n) => [
        prompt(repo, 'sess-beta', `2026-09-02T1${n}:00:00.000Z`, para(n)),
        reply(repo, 'sess-beta', `2026-09-02T1${n}:00:30.000Z`, `Done with step ${n}.`),
      ])
      .join('\n'),
  )

  const notesDir = path.join(vault, 'Widget', 'Session Notes')
  fs.mkdirSync(notesDir, { recursive: true })
  fs.writeFileSync(path.join(notesDir, '2026-09-01 Kickoff.md'), '# Kickoff\n\nPlanned the widget.\n')
  fs.writeFileSync(path.join(notesDir, '2026-09-03 Launch.md'), '# Launch\n\nShipped the widget.\n')

  return { root, repo, transcripts, vault, terms, notesDir }
}

/** A session whose id (stored as external_id, never redacted) carries an email. */
function addLeakySession(fx: Fixture) {
  const id = 'leak-dev@example.com'
  fs.writeFileSync(
    // Sorts first, so the clean sessions after it prove the run continues.
    path.join(fx.transcripts, '-Users-test-Developer-Widget', 'aaa-leak.jsonl'),
    [prompt(fx.repo, id, '2026-09-01T08:00:00.000Z', 'A perfectly clean prompt.'), reply(fx.repo, id, '2026-09-01T08:00:01.000Z', 'Clean reply.')].join('\n'),
  )
}

let pg: PGlite
let fx: Fixture

beforeAll(async () => {
  pg = await createTestDb()
}, 60_000)

afterAll(async () => {
  await pg?.close()
})

beforeEach(async () => {
  await resetTestDb(pg)
  fx = makeFixture()
})

afterEach(() => {
  setPrivateTerms(null)
  fs.rmSync(fx.root, { recursive: true, force: true })
})

/** One session in its own transcript folder, run from cwd. */
function addSession(cwd: string, id: string, text = 'Build the thing.') {
  const dir = path.join(fx.transcripts, cwd.replace(/[^A-Za-z0-9]/g, '-'))
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, `${id}.jsonl`),
    [prompt(cwd, id, '2026-09-05T10:00:00.000Z', text), reply(cwd, id, '2026-09-05T10:00:05.000Z', 'Built it.')].join('\n'),
  )
}

function makeRepo(dir: string, subject: string) {
  fs.mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-q', '-b', 'main'])
  fs.writeFileSync(path.join(dir, 'README.md'), 'hi\n')
  git(dir, ['add', '.'])
  git(dir, ['commit', '-q', '-m', subject], '2026-09-04T09:00:00-04:00')
}

interface RunOpts {
  embedder?: EmbeddingProvider
  termsPath?: string
  edits?: ProjectEdits
  gitLog?: (repo: string) => Promise<GitCommit[]>
  /** Listed but never written: read as a transcript deleted mid-run. */
  missingTranscripts?: string[]
}

async function run(argv: string[], opts: RunOpts = {}) {
  const out: Record<string, unknown>[] = []
  let err = ''
  const createDb = vi.fn(() => supabaseOverPglite(pg))
  const loadSources = vi.fn(async () => {
    const sources = await loadIngestSources({ home: fx.root, transcripts: fx.transcripts, vault: fx.vault, edits: opts.edits ?? { projects: {} }, gitLog: opts.gitLog })
    return { ...sources, transcripts: [...sources.transcripts, ...(opts.missingTranscripts ?? [])] }
  })
  const code = await runIngestCli(argv, {
    termsPath: opts.termsPath ?? fx.terms,
    loadSources,
    createDb,
    embedder: opts.embedder ?? fakeEmbedder(),
    io: { out: (l) => out.push(JSON.parse(l)), err: (t) => void (err += t) },
  })
  const byName = (name: string) => out.find((o) => o.project === name)
  return { code, out, err, createDb, loadSources, byName, project: out[0], summary: out.at(-1)?.summary as Record<string, unknown> }
}

async function stored() {
  const { rows } = await pg.query<{ kind: string; external_id: string; hashed: boolean; chunks: number; models: string[]; dims: number[] }>(`
    select s.kind, s.external_id, s.content_hash is not null as hashed,
           count(c.id)::int as chunks,
           coalesce(array_agg(distinct c.embedding_model) filter (where c.id is not null), '{}') as models,
           coalesce(array_agg(distinct extensions.vector_dims(c.embedding)) filter (where c.id is not null), '{}') as dims
    from public.sources s left join public.chunks c on c.source_id = s.id
    group by s.id order by s.kind, s.external_id`)
  return rows
}

describe('ingest against Postgres (PGlite + pgvector, real migrations)', () => {
  it('a second run over unchanged sessions and notes writes no source row (perf finding 3)', async () => {
    await run(['--project', 'Widget'])
    const versions = async () =>
      (await pg.query<{ id: string; x: string }>(`select external_id as id, xmin::text as x from public.sources where kind in ('session', 'note') order by 1`)).rows
    const before = await versions()
    expect(before.length).toBeGreaterThan(0)
    const embedder = fakeEmbedder()
    const again = await run(['--project', 'Widget'], { embedder })
    expect(again.code).toBe(0)
    expect(await versions()).toEqual(before)
    expect(embedder.calls).toEqual([])
  })

  it('re-embeds only the new text when a session grows (perf finding 2)', async () => {
    const embedder = fakeEmbedder()
    await run(['--project', 'Widget'], { embedder })
    const id = 'grow-1'
    addSession(fx.repo, id, 'First prompt of a session that keeps going.')
    await run(['--project', 'Widget'], { embedder })
    const file = path.join(fx.transcripts, fx.repo.replace(/[^A-Za-z0-9]/g, '-'), `${id}.jsonl`)
    fs.appendFileSync(file, '\n' + [prompt(fx.repo, id, '2026-09-05T10:01:00.000Z', 'x'.repeat(1500)), reply(fx.repo, id, '2026-09-05T10:01:05.000Z', 'Done.')].join('\n'))
    const calls = embedder.calls.length
    await run(['--project', 'Widget'], { embedder })
    const newTexts = embedder.calls.slice(calls).flat()
    const { rows } = await pg.query<{ n: number }>(
      `select count(*)::int as n from public.chunks c join public.sources s on s.id = c.source_id where s.external_id = $1`, [id])
    expect(rows[0].n).toBeGreaterThan(newTexts.length)
    expect(newTexts.length).toBeGreaterThan(0)
  })

  it('saves every source, skips them all on the next run, and prunes a removed note', async () => {
    const embedder = fakeEmbedder()
    const first = await run(['--project', 'Widget'], { embedder })
    expect(first.code).toBe(0)
    expect(first.err).toContain('private terms loaded: 1')
    expect(first.project).toMatchObject({
      project: 'Widget', embedder: MODEL,
      sessions: 2, sessionChunks: 5, commits: 2, commitChunks: 2, notes: 2, noteChunks: 2,
      skipped: 0, pruned: 0, failed: 0, failures: {},
    })
    expect((first.project.redactions as Record<string, number>).private).toBe(1)
    expect(first.summary).toEqual({ projects: 1, failed: 0, pruned: 0, failures: {} })

    const rows = await stored()
    const hashes = rows.filter((r) => r.kind === 'commit').map((r) => r.external_id)
    expect(hashes).toHaveLength(2)
    hashes.forEach((id) => expect(id).toMatch(/^Widget:[0-9a-f]{40}$/))
    expect(rows.map(({ kind, external_id, chunks }) => [kind, kind === 'commit' ? 'commit' : external_id, chunks])).toEqual([
      ['commit', 'commit', 1],
      ['commit', 'commit', 1],
      ['note', 'Widget/Session Notes/2026-09-01 Kickoff.md', 1],
      ['note', 'Widget/Session Notes/2026-09-03 Launch.md', 1],
      ['session', 'sess-alpha', 1],
      ['session', 'sess-beta', 4],
    ])
    for (const r of rows) {
      expect(r.hashed).toBe(true)
      expect(r.models).toEqual([MODEL])
      expect(r.dims).toEqual([384])
    }
    const { rows: leaked } = await pg.query(`select 1 from public.chunks where content ilike $1`, [`%${PRIVATE_TERM}%`])
    expect(leaked).toHaveLength(0)

    // Second run: content hashes match, so nothing is embedded or rewritten.
    embedder.calls.length = 0
    const second = await run(['--project', 'Widget'], { embedder })
    expect(second.code).toBe(0)
    expect(second.project).toMatchObject({ sessions: 2, commits: 2, notes: 2, skipped: 6, sessionChunks: 0, commitChunks: 0, noteChunks: 0, pruned: 0 })
    expect(embedder.calls).toEqual([])

    // A note deleted between runs is pruned along with its chunks.
    fs.rmSync(path.join(fx.notesDir, '2026-09-03 Launch.md'))
    const third = await run(['--project', 'Widget'], { embedder })
    expect(third.project).toMatchObject({ notes: 1, skipped: 5, pruned: 1 })
    expect(third.summary).toMatchObject({ pruned: 1 })
    const after = await stored()
    expect(after.map((r) => r.external_id)).not.toContain('Widget/Session Notes/2026-09-03 Launch.md')
    expect(after).toHaveLength(5)
    const { rows: chunkCount } = await pg.query<{ n: number }>('select count(*)::int as n from public.chunks')
    expect(chunkCount[0].n).toBe(8)
  })

  it('counts a source that fails assertClean under unredacted:*, stores nothing for it, and carries on', async () => {
    addLeakySession(fx)
    const res = await run(['--project', 'Widget'])
    expect(res.code).toBe(1)
    expect(res.project).toMatchObject({ sessions: 2, commits: 2, notes: 2, failed: 1, failures: { 'unredacted:email': 1 } })
    expect(res.summary).toMatchObject({ failed: 1, failures: { 'unredacted:email': 1 } })
    const rows = await stored()
    expect(rows).toHaveLength(6)
    expect(rows.some((r) => r.external_id.includes('@'))).toBe(false)
  })

  it('--dry-run runs the privacy gate but never opens the database', async () => {
    addLeakySession(fx)
    const embedder = fakeEmbedder()
    const res = await run(['--all', '--dry-run'], { embedder })
    expect(res.createDb).not.toHaveBeenCalled()
    expect(embedder.calls).toEqual([])
    expect(res.project).toMatchObject({ project: 'Widget', embedder: 'dry-run', sessions: 2, sessionChunks: 5, commits: 2, notes: 2, pruned: 0, failures: { 'unredacted:email': 1 } })
    expect(await stored()).toEqual([])
  })

  it('refuses to run without the private-terms file and reads nothing', async () => {
    const loadSources = vi.fn()
    const createDb = vi.fn()
    let err = ''
    const termsPath = path.join(fx.root, 'missing.txt')
    const code = await runIngestCli(['--all'], {
      termsPath,
      loadSources,
      createDb,
      embedder: fakeEmbedder(),
      io: { out: vi.fn(), err: (t) => void (err += t) },
    })
    expect(code).toBe(1)
    expect(err).toContain(`private terms file not found: ${termsPath}`)
    expect(loadSources).not.toHaveBeenCalled()
    expect(createDb).not.toHaveBeenCalled()
    expect(await stored()).toEqual([])
  })
})

describe('which projects ingest finds (same detection as stats)', () => {
  it('ingests a project outside ~/Developer and reads commits from each detected repo', async () => {
    const gadget = path.join(fx.root, 'work', 'clients', 'Gadget')
    makeRepo(gadget, 'feat: gadget')
    addSession(gadget, 'sess-gadget')
    const gitLog = vi.fn((repo: string) => readGitLog(repo))
    const res = await run(['--all', '--dry-run'], { gitLog })
    expect(res.code).toBe(0)
    expect(res.out.slice(0, -1).map((o) => o.project)).toEqual(['Gadget', 'Widget'])
    expect(res.byName('Gadget')).toMatchObject({ sessions: 1, commits: 1, notes: 0 })
    expect(res.byName('Widget')).toMatchObject({ sessions: 2, commits: 2, notes: 2 })
    expect(gitLog.mock.calls.map(([r]) => r).sort()).toEqual([gadget, fx.repo].sort())
    expect(res.summary).toEqual({ projects: 2, failed: 0, pruned: 0, failures: {} })
  })

  it('folds a worktree session into its main repo', async () => {
    const wt = path.join(fx.repo, '.claude', 'worktrees', 'feature')
    git(fx.repo, ['worktree', 'add', '-q', '-b', 'feature', wt])
    addSession(wt, 'sess-worktree')
    const res = await run(['--all', '--dry-run'])
    expect(res.out.slice(0, -1).map((o) => o.project)).toEqual(['Widget'])
    expect(res.project).toMatchObject({ sessions: 3, commits: 2 })
  })

  it('keeps two projects with the same folder name apart, numbering the second by path', async () => {
    const other = path.join(fx.root, 'work', 'Widget')
    fs.mkdirSync(other, { recursive: true })
    fs.writeFileSync(path.join(other, 'package.json'), '{}\n')
    addSession(other, 'sess-other-widget')
    const res = await run(['--all', '--dry-run'])
    expect(res.byName('Widget')).toMatchObject({ sessions: 2, commits: 2, notes: 2 })
    expect(res.byName('Widget 2')).toMatchObject({ sessions: 1, commits: 0, notes: 0 })
  })

  it('stores a three-way name clash under the same names the montage hides and renames', async () => {
    for (const dir of [path.join(fx.root, 'zz', 'widget'), path.join(fx.root, 'work', 'Widget')]) {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'package.json'), '{}\n')
      addSession(dir, `sess-${dir.length}`)
    }
    const { projects } = await planProjects(await loadIngestSources({ home: fx.root, transcripts: fx.transcripts, vault: fx.vault, edits: { projects: {} } }))
    expect(projects.map((p) => [path.relative(fx.root, p.id), p.name])).toEqual([
      ['Developer/Widget', 'Widget'],
      ['work/Widget', 'Widget 2'],
      ['zz/widget', 'widget 3'],
    ])
    const catalog = projects.map((p) => ({ id: p.id, folderName: path.basename(p.id), sessions: 1, commits: 0, lastActive: null, git: false, exists: true }))
    for (const p of projects) {
      expect(nameMapFor(catalog, { projects: { [p.id]: { hidden: true } } }).hidden).toEqual([...new Set([p.name, path.basename(p.id)])])
      expect(nameMapFor(catalog, { projects: { [p.id]: { name: 'Renamed' } } }).renames).toEqual([{ from: p.name, to: 'Renamed' }])
    }
  })

  it('skips and counts a transcript it cannot read, says so redacted with ~ for home, and keeps going', async () => {
    const gone = path.join(fx.transcripts, 'gone-dev@example.com.jsonl')
    const res = await run(['--all', '--dry-run'], { missingTranscripts: [gone] })
    expect(res.code).toBe(1)
    const skipped = res.err.split('\n').filter((l) => l.startsWith('SKIPPED'))
    expect(skipped).toHaveLength(1)
    expect(skipped[0]).toMatch(/^SKIPPED unreadable transcript ~\/projects\/\S*\[REDACTED:email\]: ENOENT/)
    expect(res.err).not.toContain(fx.root)
    expect(res.err).not.toContain('dev@example.com')
    expect(res.byName('Widget')).toMatchObject({ sessions: 2, commits: 2, notes: 2 })
    expect(res.summary).toEqual({ projects: 1, failed: 1, pruned: 0, failures: { 'transcript:unreadable': 1 } })
  })

  it('reads notes from edits.notesRoots, matched loosely to the folder or display name', async () => {
    const notesRoot = path.join(fx.root, 'Notes')
    const dir = path.join(notesRoot, 'Big Widget', 'Session Notes')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, '2026-09-04 Polish.md'), '# Polish\n\nPolished the widget.\n')
    const edits: ProjectEdits = { projects: { [fx.repo]: { name: 'Big-Widget' } }, notesRoots: [notesRoot, path.join(fx.root, 'missing')] }
    const res = await run(['--project', 'big widget'], { edits })
    expect(res.code).toBe(0)
    // Stored under the folder name; the default vault (fx.vault) is not read.
    expect(res.project).toMatchObject({ project: 'Widget', sessions: 2, notes: 1 })
    expect((await stored()).filter((r) => r.kind === 'note').map((r) => r.external_id)).toEqual(['Big Widget/Session Notes/2026-09-04 Polish.md'])
  })

  it('leaves sessions outside any project out', async () => {
    addSession(fx.root, 'sess-home')
    const res = await run(['--all', '--dry-run'])
    expect(res.out.slice(0, -1).map((o) => o.project)).toEqual(['Widget'])
    expect(res.project).toMatchObject({ sessions: 2 })
  })

  it('leaves hidden projects out entirely, and projects merged into a hidden one', async () => {
    const gadget = path.join(fx.root, 'work', 'clients', 'Gadget')
    makeRepo(gadget, 'feat: gadget')
    addSession(gadget, 'sess-gadget')
    const gizmo = path.join(fx.root, 'work', 'Gizmo')
    makeRepo(gizmo, 'feat: gizmo')
    addSession(gizmo, 'sess-gizmo')
    const res = await run(['--all', '--dry-run'], { edits: { projects: { [gadget]: { hidden: true }, [gizmo]: { mergeInto: gadget } } } })
    expect(res.code).toBe(0)
    expect(res.out.slice(0, -1).map((o) => o.project)).toEqual(['Widget'])
    expect(res.err).toContain('hidden projects left out: 2')
    expect(res.err).not.toContain('Gadget')
  })

  it('says so when every project is hidden', async () => {
    const res = await run(['--all'], { edits: { projects: { [fx.repo]: { hidden: true } } } })
    expect(res.code).toBe(1)
    expect(res.err).toContain('Every project is hidden.')
    expect(res.createDb).not.toHaveBeenCalled()
  })

  it('exits 1 with a clear message when no project is found', async () => {
    fs.rmSync(fx.transcripts, { recursive: true, force: true })
    const res = await run(['--all'])
    expect(res.code).toBe(1)
    expect(res.err).toContain('No Claude Code projects found in ~/projects.')
    expect(res.createDb).not.toHaveBeenCalled()
    expect(res.out).toEqual([])
  })

  it('--project with no match is a usage error that names nothing', async () => {
    const res = await run(['--project', 'Nope'])
    expect(res.code).toBe(1)
    expect(res.err).toContain('No project matched --project. Run with --all to ingest every project.')
    expect(res.err).not.toContain('Widget')
    expect(res.createDb).not.toHaveBeenCalled()
  })

  it('says which project failed and why, redacted, and keeps going', async () => {
    const gadget = path.join(fx.root, 'work', 'Gadget')
    makeRepo(gadget, 'feat: gadget')
    addSession(gadget, 'sess-gadget')
    const gitLog = vi.fn(async (repo: string) => {
      if (repo === gadget) throw new Error('git blew up near leak-dev@example.com')
      return readGitLog(repo)
    })
    const res = await run(['--all', '--dry-run'], { gitLog })
    expect(res.code).toBe(1)
    expect(res.err).toMatch(/^FAILED Gadget: git blew up near \[REDACTED:email\]$/m)
    expect(res.err).not.toContain('leak-dev@example.com')
    expect(res.byName('Widget')).toMatchObject({ sessions: 2, commits: 2 })
    expect(res.summary).toMatchObject({ projects: 1, failed: 1 })
  })
})

describe('a full run only prunes what it actually read', () => {
  const kinds = async () => (await stored()).map((r) => r.kind)
  const count = async (kind: string) => (await kinds()).filter((k) => k === kind).length

  it('keeps stored commits when the repo folder is gone', async () => {
    await run(['--project', 'Widget'])
    fs.rmSync(fx.repo, { recursive: true, force: true })
    const res = await run(['--project', 'Widget'])
    expect(res.project).toMatchObject({ commits: 0, pruned: 0 })
    expect(await count('commit')).toBe(2)
    expect(res.project.pruneSkipped).toContain('commit')
  })

  it('keeps stored notes when the notes root is missing or holds no notes', async () => {
    await run(['--project', 'Widget'])
    fs.rmSync(fx.vault, { recursive: true, force: true })
    const missing = await run(['--project', 'Widget'])
    expect(missing.project).toMatchObject({ notes: 0, pruned: 0 })
    expect(await count('note')).toBe(2)
    expect(missing.project.pruneSkipped).toContain('note')

    fs.mkdirSync(fx.vault, { recursive: true })
    const empty = await run(['--project', 'Widget'])
    expect(empty.project).toMatchObject({ notes: 0, pruned: 0 })
    expect(await count('note')).toBe(2)
  })

  it('keeps indexed sessions whose transcript was deleted or cannot be read', async () => {
    await run(['--project', 'Widget'])
    fs.rmSync(path.join(fx.transcripts, '-Users-test-Developer-Widget', 'alpha.jsonl'))
    const res = await run(['--project', 'Widget'], { missingTranscripts: [path.join(fx.transcripts, 'gone.jsonl')] })
    expect(res.project).toMatchObject({ sessions: 1, pruned: 0 })
    expect(await count('session')).toBe(2)
  })

  it('still drops a stored session that now fails the privacy check', async () => {
    const id = 'leak-dev@example.com'
    const dir = path.join(fx.transcripts, '-Users-test-Developer-Widget')
    await run(['--project', 'Widget'])
    // Stored earlier under looser rules.
    await pg.query(`insert into public.sources (kind, project, external_id) values ('session', 'Widget', $1)`, [id])
    addLeakySession(fx)
    const res = await run(['--project', 'Widget'])
    expect(res.project).toMatchObject({ pruned: 1 })
    expect((await stored()).map((r) => r.external_id)).not.toContain(id)
    expect(fs.existsSync(dir)).toBe(true)
  })

  it('a transcript that vanishes between plan and read fails that file only', async () => {
    const dir = path.join(fx.transcripts, '-Users-test-Developer-Widget')
    const target = {
      name: 'Widget', id: fx.repo, keys: ['widget'], repo: null, notes: [],
      files: [path.join(dir, 'aaa-gone.jsonl'), path.join(dir, 'alpha.jsonl'), path.join(dir, 'beta.jsonl')],
    }
    const totals = await ingestProject(target, { db: supabaseOverPglite(pg), embedder: fakeEmbedder(), gitLog: async () => [], io: { out: () => {}, err: () => {} } })
    expect(totals).toMatchObject({ sessions: 2, failed: 1, pruned: 0 })
    expect(await count('session')).toBe(2)
  })
})

describe('parseIngestArgs', () => {
  it('reads --transcripts as an absolute folder and refuses it with --purge-hidden', () => {
    expect(parseIngestArgs(['--all', '--transcripts', 'old/projects']).transcripts).toBe(path.resolve('old/projects'))
    expect(parseIngestArgs(['--all']).transcripts).toBeUndefined()
    expect(() => parseIngestArgs(['--all', '--transcripts'])).toThrow('--transcripts needs a folder')
    expect(() => parseIngestArgs(['--all', '--transcripts', '--dry-run'])).toThrow('--transcripts needs a folder')
    expect(() => parseIngestArgs(['--all', '--transcripts', '/x', '--purge-hidden'])).toThrow('cannot be used with --transcripts')
  })

  it('hands --transcripts to loadSources', async () => {
    const loadSources = vi.fn(async () => { throw new Error('stop here') })
    const code = await runIngestCli(['--all', '--transcripts', '/backup/projects'], {
      termsPath: fx.terms, loadSources, createDb: vi.fn(), embedder: fakeEmbedder(), io: { out: () => {}, err: () => {} },
    })
    expect(code).toBe(1)
    expect(loadSources).toHaveBeenCalledWith({ transcripts: path.resolve('/backup/projects') })
  })

  it('needs --project or --all', () => {
    expect(() => parseIngestArgs([])).toThrow(UsageError)
    expect(parseIngestArgs(['--all'])).toEqual({ all: true, project: undefined, maxSessions: Infinity, allowNoTerms: false, dryRun: false, purgeHidden: false, since: undefined, until: undefined })
  })

  it('reads every flag', () => {
    expect(parseIngestArgs(['--project', 'Widget', '--max-sessions', '5', '--allow-no-private-terms', '--dry-run'])).toEqual({
      all: false, project: 'Widget', maxSessions: 5, allowNoTerms: true, dryRun: true, purgeHidden: false, since: undefined, until: undefined,
    })
  })

  it.each([['0'], ['-1'], ['2.5'], ['x'], [undefined]])('rejects --max-sessions %s', (raw) => {
    const argv = ['--all', '--max-sessions', ...(raw === undefined ? [] : [raw])]
    expect(() => parseIngestArgs(argv)).toThrow('--max-sessions needs a positive whole number')
  })
})

describe('--since / --until', () => {
  it('parses dates and rejects bad ones like --max-sessions does', () => {
    expect(parseIngestArgs(['--all', '--since', '2026-09-02', '--until', '2026-09-30'])).toMatchObject({ since: '2026-09-02', until: '2026-09-30' })
    for (const flag of ['--since', '--until']) {
      for (const raw of ['x', '2026-13-01', '2026-02-30', '09/02/2026', undefined]) {
        const argv = ['--all', flag, ...(raw === undefined ? [] : [raw])]
        expect(() => parseIngestArgs(argv)).toThrow(`${flag} needs a date like 2026-01-31`)
      }
    }
    expect(() => parseIngestArgs(['--all', '--since', '2026-09-05', '--until', '2026-09-01'])).toThrow('--since is after --until')
  })

  it('exits 1 with the usage line on an invalid date', async () => {
    const res = await run(['--all', '--since', 'nope'])
    expect(res.code).toBe(1)
    expect(res.err).toContain('--since needs a date like 2026-01-31')
    expect(res.loadSources).not.toHaveBeenCalled()
  })

  it('--since keeps only sessions, commits and notes from that day on', async () => {
    const res = await run(['--project', 'Widget', '--since', '2026-09-02'])
    expect(res.code).toBe(0)
    expect(res.project).toMatchObject({ sessions: 1, commits: 1, notes: 1, since: '2026-09-02' })
    expect((await stored()).map((r) => r.external_id).filter((id) => !id.startsWith('Widget:'))).toEqual(['Widget/Session Notes/2026-09-03 Launch.md', 'sess-beta'])
  })

  it('reads --since as local midnight: a session at 02:00Z is the previous day in New York', async () => {
    const tz = process.env.TZ
    process.env.TZ = 'America/New_York'
    try {
      // sess-alpha is 2026-09-01T10:00Z = 06:00 local, sess-beta 2026-09-02 10:00Z+ local morning
      const res = await run(['--project', 'Widget', '--since', '2026-09-02'])
      expect(res.project).toMatchObject({ sessions: 1 })
      const ids = (await stored()).map((r) => r.external_id)
      expect(ids).toContain('sess-beta')
      expect(ids).not.toContain('sess-alpha')
    } finally {
      if (tz === undefined) delete process.env.TZ
      else process.env.TZ = tz
    }
  })

  it('--until includes the whole last day', async () => {
    const res = await run(['--project', 'Widget', '--until', '2026-09-01'])
    expect(res.project).toMatchObject({ sessions: 1, commits: 1, notes: 1, until: '2026-09-01' })
    expect((await stored()).map((r) => r.external_id).filter((id) => !id.startsWith('Widget:'))).toEqual(['Widget/Session Notes/2026-09-01 Kickoff.md', 'sess-alpha'])
  })

  it('a narrower run skips older sources but never deletes what is already stored', async () => {
    await run(['--project', 'Widget'])
    const before = await stored()
    expect(before).toHaveLength(6)
    const narrow = await run(['--project', 'Widget', '--since', '2026-09-03'])
    expect(narrow.project).toMatchObject({ sessions: 0, notes: 1, pruned: 0 })
    expect(narrow.summary).toMatchObject({ pruned: 0 })
    expect(await stored()).toEqual(before)
  })

  it('--dry-run reflects the range', async () => {
    const res = await run(['--all', '--dry-run', '--since', '2026-09-02'])
    expect(res.project).toMatchObject({ embedder: 'dry-run', sessions: 1, commits: 1, notes: 1 })
    expect(res.err).toContain('since 2026-09-02')
  })
})

describe('scripts/ingest.mts', () => {
  it('exits non-zero without data/private-terms.txt in the working directory', () => {
    const repo = process.cwd()
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cahoots-ingest-cli-'))
    try {
      const res = spawnSync(
        path.join(repo, 'node_modules', '.bin', 'tsx'),
        ['--tsconfig', path.join(repo, 'tsconfig.json'), path.join(repo, 'scripts', 'ingest.mts'), '--all'],
        { cwd, encoding: 'utf8', timeout: 60_000 },
      )
      expect(res.status).toBe(1)
      expect(res.stderr).toMatch(/private terms file not found: \S*cahoots-ingest-cli-\w+\/data\/private-terms\.txt/)
      expect(res.stdout).toBe('')
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('resilient loading and stored titles', () => {
  const titles = async () => (await pg.query<{ kind: string; title: string | null }>('select kind, title from public.sources order by kind, external_id')).rows

  it('prints only a redacted message when loading sources fails', async () => {
    const out: string[] = []
    let err = ''
    const code = await runIngestCli(['--all', '--dry-run'], {
      termsPath: fx.terms,
      loadSources: async () => {
        throw new Error(`EACCES: open ${os.homedir()}/x/leak-dev@example.com`)
      },
      createDb: () => supabaseOverPglite(pg),
      embedder: fakeEmbedder(),
      io: { out: (l) => out.push(l), err: (t) => void (err += t) },
    })
    expect(code).toBe(1)
    expect(err).toMatch(/^FAILED loading sources: EACCES: open ~\/x\/\[REDACTED:email\]$/m)
    expect(err).not.toContain('dev@example.com')
    expect(err).not.toContain(os.homedir())
    expect(out).toEqual([])
  })

  it('skips an unreadable note and folder, says so redacted, and ingests the rest', async () => {
    const bad = path.join(fx.notesDir, '2026-09-04 locked-dev@example.com.md')
    fs.writeFileSync(bad, '# Locked\n')
    fs.chmodSync(bad, 0o000)
    const lockedDir = path.join(fx.transcripts, 'locked-dir')
    fs.mkdirSync(lockedDir)
    fs.chmodSync(lockedDir, 0o000)
    try {
      const res = await run(['--all', '--dry-run'])
      const skipped = res.err.split('\n').filter((l) => l.startsWith('SKIPPED'))
      expect(skipped).toHaveLength(2)
      expect(skipped.some((l) => /^SKIPPED unreadable note ~\/.*\[REDACTED:email\].*: EACCES/.test(l))).toBe(true)
      expect(skipped.some((l) => l.startsWith('SKIPPED unreadable transcript folder ~/projects/locked-dir: EACCES'))).toBe(true)
      expect(res.err).not.toContain(fx.root)
      expect(res.err).not.toContain('dev@example.com')
      expect(res.byName('Widget')).toMatchObject({ sessions: 2, commits: 2, notes: 2 })
      expect(res.summary).toMatchObject({ failed: 2, failures: { 'note:unreadable': 1, 'transcript-dir:unreadable': 1 } })
      expect(res.code).toBe(1)
    } finally {
      fs.chmodSync(bad, 0o600)
      fs.chmodSync(lockedDir, 0o700)
    }
  })

  it('scrubs home folders from session and note titles, redacts them, and caps them at 200', async () => {
    const dir = path.join(fx.transcripts, '-Users-test-Developer-Widget')
    fs.writeFileSync(
      path.join(dir, 'titled.jsonl'),
      [
        line({ type: 'custom-title', customTitle: 'Fix /Users/someone/secret-app for dev@example.com', sessionId: 'sess-titled' }),
        prompt(fx.repo, 'sess-titled', '2026-09-04T10:00:00.000Z', 'Do the thing.'),
        reply(fx.repo, 'sess-titled', '2026-09-04T10:00:05.000Z', 'Done.'),
      ].join('\n'),
    )
    fs.writeFileSync(path.join(dir, 'long.jsonl'), [
      line({ type: 'custom-title', customTitle: 'word '.repeat(80), sessionId: 'sess-long' }),
      prompt(fx.repo, 'sess-long', '2026-09-04T11:00:00.000Z', 'Another.'),
      reply(fx.repo, 'sess-long', '2026-09-04T11:00:05.000Z', 'Ok.'),
    ].join('\n'))
    fs.writeFileSync(path.join(fx.notesDir, '2026-09-05 Paths.md'), '# Worked in /Users/someone/Developer/Widget\n\nBody.\n')
    await run(['--all'])
    const all = (await titles()).map((t) => t.title ?? '')
    expect(all).toContain('Fix ~/secret-app for [REDACTED:email]')
    expect(all).toContain('Worked in ~/Developer/Widget')
    expect(all.join('\n')).not.toContain('/Users/someone')
    expect(all.join('\n')).not.toContain('dev@example.com')
    expect(Math.max(...all.map((t) => t.length))).toBeLessThanOrEqual(200)
    expect(all.some((t) => t.length > 150)).toBe(true)
  })
})

describe('sessions shared across projects and hidden-project cleanup', () => {
  function addProject(name: string, sessionId: string) {
    const dir = path.join(fx.root, 'work', name)
    makeRepo(dir, `feat: ${name}`)
    addSession(dir, sessionId)
    return dir
  }

  it('counts a session id that shows up in two projects, prints no id, and stores one row', async () => {
    const gadget = addProject('Gadget', 'sess-shared-dev')
    const gizmo = addProject('Gizmo', 'sess-shared-dev')
    expect(gadget).not.toBe(gizmo)
    const res = await run(['--all'])
    expect(res.err).toContain('session ids shared by more than one project: 1')
    expect(res.err).not.toContain('sess-shared-dev')
    const rows = await stored()
    expect(rows.filter((r) => r.external_id === 'sess-shared-dev')).toHaveLength(1)
  })

  it('does not count distinct session ids or two files of one project', async () => {
    addProject('Gadget', 'sess-gadget')
    const res = await run(['--all', '--dry-run'])
    expect(res.err).not.toContain('session ids shared')
  })

  it('keeps a hidden project stored by default and says how many are still there', async () => {
    const gadget = addProject('Gadget', 'sess-gadget')
    await run(['--all'])
    const res = await run(['--all'], { edits: { projects: { [gadget]: { hidden: true } } } })
    expect(res.code).toBe(0)
    expect(res.err).toContain('hidden projects still stored: 1')
    expect(res.err).not.toContain('Gadget')
    expect(res.summary).not.toHaveProperty('hiddenRemoved')
    const left = await pg.query<{ project: string }>('select distinct project from public.sources order by project')
    expect(left.rows.map((r) => r.project)).toEqual(['Gadget', 'Widget'])
  })

  it('--purge-hidden on a full run deletes what an earlier run stored for a project hidden since', async () => {
    const gadget = addProject('Gadget', 'sess-gadget')
    await run(['--all'])
    expect((await stored()).some((r) => r.external_id.startsWith('Gadget:') || r.external_id === 'sess-gadget')).toBe(true)
    const res = await run(['--all', '--purge-hidden'], { edits: { projects: { [gadget]: { hidden: true } } } })
    expect(res.code).toBe(0)
    expect(res.summary).toMatchObject({ hiddenRemoved: 2 })
    const left = await pg.query<{ project: string }>('select distinct project from public.sources')
    expect(left.rows.map((r) => r.project)).toEqual(['Widget'])
    expect(res.err).not.toContain('Gadget')
  })

  it('a ranged run and a dry run leave a hidden project stored even with --purge-hidden', async () => {
    const gadget = addProject('Gadget', 'sess-gadget')
    await run(['--all'])
    const edits = { projects: { [gadget]: { hidden: true } } }
    await run(['--all', '--purge-hidden', '--since', '2026-09-01'], { edits })
    await run(['--all', '--purge-hidden', '--dry-run'], { edits })
    const left = await pg.query<{ project: string }>('select distinct project from public.sources order by project')
    expect(left.rows.map((r) => r.project)).toEqual(['Gadget', 'Widget'])
  })
})

describe('prefetchGitLogs', () => {
  const commit = (repo: string) => [{ repo, hash: repo }] as unknown as GitCommit[]

  it('reads at most 4 at once, hands results over per repo and rethrows a failure at its turn', async () => {
    const repos = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']
    let active = 0
    let peak = 0
    const read = vi.fn(async (repo: string) => {
      active++
      peak = Math.max(peak, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      if (repo === 'r3') throw new Error('boom')
      return commit(repo)
    })
    const range = { since: '2026-01-01', until: undefined }
    const get = prefetchGitLogs([...repos.map((repo) => ({ repo })), { repo: null }], read, range)
    for (const repo of repos) {
      if (repo === 'r3') await expect(get(repo, range)).rejects.toThrow('boom')
      else expect(await get(repo, range)).toEqual(commit(repo))
    }
    expect(peak).toBeLessThanOrEqual(4)
    expect(read).toHaveBeenCalledTimes(7)
  })

  it('falls back to a direct read for an unknown repo or a different range', async () => {
    const read = vi.fn(async (repo: string) => commit(repo))
    const get = prefetchGitLogs([{ repo: 'a' }], read, { since: 'x' })
    expect(await get('b')).toEqual(commit('b'))
    expect(await get('a', { since: 'y' })).toEqual(commit('a'))
    expect(read).toHaveBeenCalledWith('b', undefined)
  })
})
