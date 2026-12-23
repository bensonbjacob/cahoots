// Ingest Claude Code sessions, git history and vault notes for one project at a time, plus the CLI
// around it (scripts/ingest.mts is a thin wrapper). Every source is injectable so the whole flow
// runs in tests against fake fixtures and an in-process Postgres.
// Output is counts only, never transcript text. The one error line per failed project is redacted
// first (error messages can quote content).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listTranscripts, pickTitle, readTranscript, type TitleCollector } from '@/lib/ingest/transcripts'
import { readGitLog } from '@/lib/ingest/git'
import { readVaultNotes } from '@/lib/ingest/notes'
import { resolveProjects, storedNames, type ProjectEdits } from '@/lib/projects/catalog'
import { createDetector, isVaultProject, realDeps, resolveNotesRoots, type Detection } from '@/lib/projects/detect'
import { loadEdits } from '@/lib/projects/files'
import { redact } from '@/lib/redact'
import { requirePrivateTerms } from '@/lib/redact/private-terms-file'
import { chunkCommit, chunkNote, chunkSession, scrubHome, type Chunk } from './chunk'
import {
  assertSourceClean,
  deleteProjectSources,
  failureCategories,
  localNoon,
  noteExternalId,
  pruneStaleSources,
  loadSourceStates,
  saveSource,
  saveSources,
  type SourceState,
  type BulkResult,
  type SaveResult,
  type SourceInput,
  type SourceKind,
} from './store'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { EmbeddingProvider } from '@/lib/embed'
import type { GitCommit, TranscriptMessage, VaultNote } from '@/lib/types'
import { localDayEnd, localDayStart } from '../dates/range'

export const USAGE = 'Usage: scripts/ingest.mts --project Name [--max-sessions N] | --all  [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--transcripts DIR] [--allow-no-private-terms] [--dry-run] [--purge-hidden]'

export interface IngestIO {
  /** One JSON line per project, then the summary (stdout). */
  out(line: string): void
  /** Progress and errors, written as-is (stderr). */
  err(text: string): void
}

const consoleIO: IngestIO = {
  out: (line) => console.log(line),
  err: (text) => void process.stderr.write(text),
}

export interface IngestSources {
  home: string
  /** Folder the transcripts were listed from (named in the "nothing found" message). */
  transcriptsRoot: string
  /** Top-level transcript files (no subagents). */
  transcripts: readonly string[]
  /** Notes from every notes root. */
  notes: readonly VaultNote[]
  /** False when a notes root does not exist. Unset (hand-built sources) counts as read. */
  notesRootsFound?: boolean
  /** Absolute notes roots; a session folder directly inside one is a notes project. Unset means none. */
  notesRoots?: readonly string[]
  /** The user's edits (display names); stored names come from storedNames, never from edits. */
  edits: ProjectEdits
  /** Project for a session's first working directory, as stats detects it. */
  detect(cwd: string): Detection | null
  /** Commits of a detected repo root. */
  gitLog(repo: string, opts?: { since?: string; until?: string }): Promise<GitCommit[]>
  /** Folders and notes that could not be read while loading, with the error. */
  loadErrors?: { kind: 'transcript-dir' | 'note'; file: string; error: unknown }[]
}

/** One detected project, ready to ingest. */
export interface IngestProject {
  /** Stored project name: the folder name, numbered when two projects share one. */
  name: string
  /** Detected project id (absolute folder path). */
  id: string
  /** Squashed folder and display names: what --project and notes folders match against. */
  keys: string[]
  files: string[]
  /** Repo root to read commits from, or null. */
  repo: string | null
  notes: VaultNote[]
  /** Whether the notes source was really read (roots exist and held notes). Unset counts as read. */
  notesRead?: boolean
}

export interface IngestPlan {
  projects: IngestProject[]
  /** Transcripts that could not be read (permission error, deleted mid-run), with the error. */
  unreadable: { file: string; error: unknown }[]
  /** Projects left out because the user hid them (or merged them into a hidden one). */
  hidden: number
  /** Stored names of the hidden projects, so a full run can drop what an earlier run stored. */
  hiddenNames: string[]
  /** Session ids that appear in more than one project (sessions are keyed by id alone). */
  sharedSessionIds: number
}

export interface IngestDeps {
  /** null: dry run. Same chunking and privacy gate, nothing embedded or written. */
  db: SupabaseClient | null
  embedder: EmbeddingProvider
  gitLog: IngestSources['gitLog']
  maxSessions?: number
  /** Inclusive calendar dates (YYYY-MM-DD). Sources outside are skipped, never pruned. */
  since?: string
  until?: string
  io?: IngestIO
  /** Without a database: receives each source that passed the privacy gate, with its redacted excerpts. */
  onClean?: (source: SourceInput, chunks: Chunk[]) => void
}

export interface ProjectTotals {
  notes: number
  noteChunks: number
  sessions: number
  sessionChunks: number
  commits: number
  commitChunks: number
  skipped: number
  pruned: number
  failed: number
  /** Kinds whose stale-source prune was skipped because their source was not read. */
  pruneSkipped: SourceKind[]
  failures: Record<string, number>
  redactions: Record<string, number>
}

export interface LoadSourcesOptions {
  home?: string
  /** Defaults to ~/.claude/projects. */
  transcripts?: string
  /** Notes root used when edits have no notesRoots (test seam). Absent means no notes. */
  vault?: string
  /** Defaults to data/projects.json under root. */
  edits?: ProjectEdits
  root?: string
  detect?: IngestSources['detect']
  gitLog?: IngestSources['gitLog']
}

export async function loadIngestSources(opts: LoadSourcesOptions = {}): Promise<IngestSources> {
  const home = opts.home ?? os.homedir()
  const transcriptsRoot = opts.transcripts ?? path.join(home, '.claude', 'projects')
  const edits = opts.edits ?? (await loadEdits(opts.root))
  const roots = resolveNotesRoots(edits.notesRoots ?? (opts.vault ? [opts.vault] : []), home)
  const loadErrors: NonNullable<IngestSources['loadErrors']> = []
  return {
    home,
    transcriptsRoot,
    transcripts: await listTranscripts(transcriptsRoot, {
      includeSubagents: false,
      onError: (file, error) => loadErrors.push({ kind: 'transcript-dir', file, error }),
    }),
    // A missing root reads as no notes.
    notes: (await Promise.all(roots.map((r) => readVaultNotes(r, { onError: (file, error) => loadErrors.push({ kind: 'note', file, error }) })))).flat(),
    loadErrors,
    notesRootsFound: roots.every((r) => fs.existsSync(r)),
    notesRoots: roots,
    edits,
    detect: opts.detect ?? createDetector({ ...realDeps(), home, notesRoots: roots }),
    gitLog: opts.gitLog ?? ((repo, range) => readGitLog(repo, range)),
  }
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * Group sessions by the project stats detects from their first working directory. Sessions run
 * in a vault notes folder fold into the code project of the same (squashed) name, as in stats.
 * Sessions outside any project (home, containers) are left out. Notes go to the first project
 * whose folder or display name matches their folder. A transcript that can't be read is left out
 * and reported in `unreadable`.
 */
export async function planProjects(sources: IngestSources): Promise<IngestPlan> {
  const byId = new Map<string, Detection & { files: string[] }>()
  const unreadable: IngestPlan['unreadable'] = []
  const sessionIdOf = new Map<string, string>()
  const files = [...sources.transcripts]
  let next = 0
  async function worker() {
    while (next < files.length) {
      const file = files[next++]
      let cwd = ''
      let sessionId = ''
      try {
        // readTranscript skips automated (sdk-*) sessions by default.
        for await (const m of readTranscript(file)) {
          if (m.cwd) {
            cwd = m.cwd
            sessionId = m.sessionId
            break
          }
        }
      } catch (error) {
        unreadable.push({ file, error })
        continue
      }
      const d = cwd ? sources.detect(cwd) : null
      if (!d) continue
      sessionIdOf.set(file, sessionId)
      let f = byId.get(d.id)
      if (!f) byId.set(d.id, (f = { ...d, files: [] }))
      f.files.push(file)
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))

  const codeByName = new Map<string, Detection & { files: string[] }>()
  const notesRoots = sources.notesRoots ?? []
  for (const f of byId.values()) if (!isVaultProject(f.id, notesRoots)) codeByName.set(squash(path.basename(f.id)), f)
  for (const f of [...byId.values()]) {
    if (!isVaultProject(f.id, notesRoots)) continue
    const target = codeByName.get(squash(path.basename(f.id)))
    if (!target) continue
    target.files.push(...f.files)
    byId.delete(f.id)
  }

  const detected = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
  const catalog = detected.map((d) => ({ id: d.id, folderName: path.basename(d.id), sessions: 0, commits: 0, lastActive: null, git: d.git, exists: d.exists }))
  const resolved = resolveProjects(catalog, sources.edits)
  const names = storedNames(catalog)
  const projects: IngestProject[] = detected.map((d) => {
    const folderName = path.basename(d.id)
    const name = names.get(d.id)!
    const keys = [...new Set([squash(folderName), squash(resolved.get(d.id)!.name)])]
    return { name, id: d.id, keys, files: d.files.sort(), repo: d.git && d.exists ? d.id : null, notes: [], notesRead: sources.notesRootsFound !== false && sources.notes.length > 0 }
  })
  for (const note of sources.notes) {
    const key = squash(note.project)
    projects.find((p) => p.keys.includes(key))?.notes.push(note)
  }
  // Hidden means gone from the year: a hidden project's sessions, commits and notes are never
  // embedded or stored. Notes are matched first so a hidden project's notes go with it.
  const shown = projects.filter((p) => !resolved.get(p.id)!.hidden)
  const hiddenProjects = projects.filter((p) => resolved.get(p.id)!.hidden)
  const owners = new Map<string, Set<string>>()
  for (const p of projects) {
    for (const f of p.files) {
      const id = sessionIdOf.get(f)
      if (id) (owners.get(id) ?? owners.set(id, new Set()).get(id)!).add(p.id)
    }
  }
  const sharedSessionIds = [...owners.values()].filter((o) => o.size > 1).length
  return {
    projects: shown.sort((a, b) => a.name.localeCompare(b.name)),
    unreadable,
    hidden: hiddenProjects.length,
    hiddenNames: hiddenProjects.map((p) => p.name),
    sharedSessionIds,
  }
}

/** `~/...` for paths under home. */
function shortPath(p: string, home: string): string {
  const rel = path.relative(home, p)
  return rel === '' ? '~' : rel.startsWith('..') || path.isAbsolute(rel) ? p : `~/${rel}`
}

/** Every `home` or `home/...` in free text written as `~`. */
function shortenHome(text: string, home: string): string {
  return text.replace(new RegExp(`${home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`, 'g'), '~')
}

/**
 * Same reading of --since as stats and `git --since`: local midnight of the bare date, for sessions
 * and commits alike. --until is inclusive of its whole local day.
 */
function inRange(iso: string, since?: string, until?: string): boolean {
  const t = Date.parse(iso)
  if (since && t < localDayStart(since)) return false
  if (until && t >= localDayEnd(until)) return false
  return true
}

/** A title for the source row: home folders collapsed, redacted, then cut and redacted again. */
function storedTitle(raw: string, limit = 200): string {
  const text = redact(scrubHome(raw)).text
  if (text.length <= limit) return text
  let lim = limit
  for (;;) {
    let cut = text.slice(0, lim)
    // Never cut inside a redaction placeholder.
    const open = cut.lastIndexOf('[REDACTED:')
    if (open !== -1 && cut.indexOf(']', open) === -1) cut = cut.slice(0, open)
    const r = redact(cut.trimEnd()).text
    if (r.length <= limit) return r
    lim -= r.length - limit
  }
}

const isUnredacted = (e: unknown) => failureCategories(e).some((c) => c.startsWith('unredacted:'))

export async function ingestProject(target: IngestProject, deps: IngestDeps): Promise<ProjectTotals> {
  const { db, embedder } = deps
  const project = target.name
  const maxSessions = deps.maxSessions ?? Infinity
  const { since, until } = deps
  const io = deps.io ?? consoleIO
  const started = Date.now()
  const totals: ProjectTotals = {
    notes: 0, noteChunks: 0, sessions: 0, sessionChunks: 0, commits: 0, commitChunks: 0,
    skipped: 0, pruned: 0, failed: 0, pruneSkipped: [],
    failures: {},
    redactions: {},
  }
  const tally = (counts: Record<string, number>) => {
    for (const [k, v] of Object.entries(counts)) totals.redactions[k] = (totals.redactions[k] ?? 0) + v
  }
  const fail = (err: unknown, n = 1) => {
    totals.failed += n
    for (const c of failureCategories(err)) totals.failures[c] = (totals.failures[c] ?? 0) + n
  }

  // What is stored already, so unchanged sessions and notes cost no write. If this read fails,
  // every source is simply upserted as before.
  const known: Map<string, SourceState> = db
    ? await loadSourceStates(db, project, ['session', 'note']).catch(() => new Map<string, SourceState>())
    : new Map<string, SourceState>()

  // Dry run: same chunking and the same assertSourceClean gate saveSource applies, but nothing is
  // embedded or written. Proves the privacy gate holds over the whole corpus without a database.
  async function save(source: SourceInput, chunks: Chunk[]): Promise<SaveResult> {
    if (!db) {
      assertSourceClean(source, chunks)
      deps.onClean?.(source, chunks)
      return { sourceId: '', chunks: chunks.length, skipped: false }
    }
    return saveSource(db, embedder, source, chunks, known.get(source.externalId))
  }

  async function saveMany(items: { source: SourceInput; chunks: Chunk[] }[]): Promise<BulkResult> {
    if (db) return saveSources(db, embedder, items)
    const res: BulkResult = { saved: 0, skipped: 0, chunks: 0, failed: 0, failures: {}, seen: [] }
    for (const { source, chunks } of items) {
      try {
        assertSourceClean(source, chunks)
        deps.onClean?.(source, chunks)
        res.saved++
        res.chunks += chunks.length
        res.seen.push(source.externalId)
      } catch (e) {
        res.failed++
        for (const c of failureCategories(e)) res.failures[c] = (res.failures[c] ?? 0) + 1
      }
    }
    return res
  }

  // External ids still present this run. Sources that failed assertClean are left out on purpose,
  // so prune drops any copy stored under older, looser redaction rules.
  const seen = new Set<string>()
  const prunable: SourceKind[] = ['commit', 'note']
  const unredactedSessions = new Set<string>()
  const skipPrune = (kind: SourceKind) => {
    const i = prunable.indexOf(kind)
    if (i === -1) return
    prunable.splice(i, 1)
    totals.pruneSkipped.push(kind)
  }

  for (const file of target.files) {
    if (totals.sessions >= maxSessions) break
    const messages: TranscriptMessage[] = []
    const titles: TitleCollector = {}
    try {
      // readTranscript skips automated (sdk-*) sessions by default.
      for await (const m of readTranscript(file, { titles })) messages.push(m)
    } catch (e) {
      // Deleted or locked since planning. Its session stays indexed: nothing here prunes sessions.
      fail(e)
      continue
    }
    if (!messages.some((m) => m.kind === 'prompt')) continue
    // Same rule as stats: a session counts when any of it falls in the range, so one that
    // started before --since and ran past it is kept whole.
    if (!inRange(messages[messages.length - 1].timestamp, since) || !inRange(messages[0].timestamp, undefined, until)) continue
    // Raw title goes to the chunker, which scrubs and redacts it; the source row gets the redacted one.
    const rawTitle = pickTitle(titles)
    const chunks = chunkSession(messages, { title: rawTitle })
    chunks.forEach((c) => tally(c.redactionCounts))
    const externalId = messages[0].sessionId
    try {
      const res = await save(
        {
          kind: 'session',
          project,
          externalId,
          title: rawTitle ? storedTitle(rawTitle) : null,
          startedAt: messages[0].timestamp,
          endedAt: messages[messages.length - 1].timestamp,
          metadata: { file: path.basename(file), messages: messages.length },
        },
        chunks,
      )
      seen.add(externalId)
      totals.sessions++
      totals.sessionChunks += res.chunks
      if (res.skipped) totals.skipped++
    } catch (e) {
      if (isUnredacted(e)) unredactedSessions.add(externalId)
      else seen.add(externalId)
      fail(e)
    }
    io.err(`\r${project}: sessions ${totals.sessions}  chunks ${totals.sessionChunks}`)
  }
  io.err('\n')
  const commits = target.repo ? await deps.gitLog(target.repo, { since, until: until && `${until} 23:59:59` }) : null
  if (commits) {
    const items = commits.map((commit) => {
      const chunk = chunkCommit(commit)
      tally(chunk.redactionCounts)
      return {
        source: {
          kind: 'commit' as const,
          project,
          externalId: `${project}:${commit.hash}`,
          startedAt: commit.authorDate,
          metadata: { filesChanged: commit.filesChanged, insertions: commit.insertions, deletions: commit.deletions },
        },
        chunks: [chunk],
      }
    })
    const res = await saveMany(items)
    res.seen.forEach((id) => seen.add(id))
    totals.commits += res.saved + res.skipped
    totals.commitChunks += res.chunks
    totals.skipped += res.skipped
    totals.failed += res.failed
    for (const [k, v] of Object.entries(res.failures)) totals.failures[k] = (totals.failures[k] ?? 0) + v
  }

  // Vault session notes: hand-written summaries, often the best narrative source.
  for (const note of target.notes) {
    // Notes carry a calendar date, so compare dates as text (ISO dates sort).
    if ((since && note.date < since) || (until && note.date > until)) continue
    // Local noon, not the bare date: 'YYYY-MM-DD' is stored as UTC midnight, a day early here.
    const occurredAt = localNoon(note.date)
    const chunks = chunkNote(note).map((c) => ({ ...c, occurredAt }))
    chunks.forEach((c) => tally(c.redactionCounts))
    // Vault-relative id: the absolute path contains the home folder (a person's name).
    const externalId = noteExternalId(note.project, path.basename(note.path))
    try {
      const res = await save(
        { kind: 'note', project, externalId, title: storedTitle(note.title), startedAt: occurredAt },
        chunks,
      )
      seen.add(externalId)
      totals.notes++
      totals.noteChunks += res.chunks
      if (res.skipped) totals.skipped++
    } catch (e) {
      if (!isUnredacted(e)) seen.add(externalId)
      fail(e)
    }
  }

  // A ranged run did not look at everything, so it cannot tell which commits and notes are gone.
  if (since || until) prunable.length = 0
  // Nor can a run whose source was missing: no repo, or no notes read. Deleting then would wipe the index.
  if (!commits) skipPrune('commit')
  if (target.notesRead === false) skipPrune('note')
  try {
    if (db) {
      totals.pruned = await pruneStaleSources(db, project, prunable, seen)
      // Sessions are never pruned by absence: Claude Code deletes transcripts after 30 days and the
      // index should outlive that. Only one read this run that no longer passes the privacy gate goes.
      if (unredactedSessions.size > 0) {
        const ids = [...unredactedSessions]
        const found = await db.from('sources').select('id').eq('project', project).eq('kind', 'session').in('external_id', ids)
        if (found.error) throw new Error(`list unredacted sessions: ${found.error.message}`)
        const del = await db.from('sources').delete().eq('project', project).eq('kind', 'session').in('external_id', ids)
        if (del.error) throw new Error(`delete unredacted sessions: ${del.error.message}`)
        totals.pruned += found.data?.length ?? 0
      }
    }
  } catch (e) {
    fail(e)
  }

  io.out(JSON.stringify({ project, embedder: db ? embedder.id : 'dry-run', ...(since && { since }), ...(until && { until }), ...totals, seconds: Math.round((Date.now() - started) / 1000) }))
  return totals
}

/**
 * Starts every project's git history read up front, GIT_CONCURRENCY at a time, and returns a
 * gitLog that hands each result over at the project's turn. A failed read is rethrown there, so
 * it fails that project alone, as before. A repo or range not prefetched falls back to a direct read.
 */
export function prefetchGitLogs(
  projects: readonly { repo: string | null }[],
  gitLog: IngestSources['gitLog'],
  range: { since?: string; until?: string },
  concurrency = 4,
): IngestSources['gitLog'] {
  type Settled = { ok: true; value: GitCommit[] } | { ok: false; error: unknown }
  const pending = new Map<string, Promise<Settled>>()
  const queue = [...new Set(projects.flatMap((p) => (p.repo ? [p.repo] : [])))]
  let next = 0
  const results = new Map<string, (s: Settled) => void>()
  for (const repo of queue) pending.set(repo, new Promise<Settled>((resolve) => results.set(repo, resolve)))
  async function worker() {
    while (next < queue.length) {
      const repo = queue[next++]
      let s: Settled
      try {
        s = { ok: true, value: await gitLog(repo, range) }
      } catch (error) {
        s = { ok: false, error }
      }
      results.get(repo)!(s)
    }
  }
  for (let i = 0; i < Math.min(concurrency, queue.length); i++) void worker()
  return async (repo, opts) => {
    const p = pending.get(repo)
    if (!p || opts?.since !== range.since || opts?.until !== range.until) return gitLog(repo, opts)
    pending.delete(repo)
    const s = await p
    if (!s.ok) throw s.error
    return s.value
  }
}

export interface IngestArgs {
  project?: string
  all: boolean
  maxSessions: number
  allowNoTerms: boolean
  /** Delete the stored rows of hidden projects (full, non-dry runs only). Irreversible for sessions. */
  purgeHidden: boolean
  dryRun: boolean
  since?: string
  until?: string
  /** Read transcripts from this folder (say, an old backup of ~/.claude/projects) instead of the default. */
  transcripts?: string
}

export class UsageError extends Error {}

export function parseIngestArgs(argv: readonly string[]): IngestArgs {
  const arg = (name: string) => {
    const i = argv.indexOf(`--${name}`)
    return i === -1 ? undefined : argv[i + 1]
  }
  const project = arg('project')
  const all = argv.includes('--all')
  if (!project && !all) throw new UsageError('')
  let maxSessions = Infinity
  if (argv.includes('--max-sessions')) {
    const raw = arg('max-sessions')
    if (!raw || !/^\d+$/.test(raw) || Number(raw) < 1) throw new UsageError('--max-sessions needs a positive whole number')
    maxSessions = Number(raw)
  }
  const date = (name: 'since' | 'until') => {
    if (!argv.includes(`--${name}`)) return undefined
    const raw = arg(name)
    const d = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : null
    if (!raw || !d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) throw new UsageError(`--${name} needs a date like 2026-01-31`)
    return raw
  }
  const since = date('since')
  const until = date('until')
  if (since && until && since > until) throw new UsageError('--since is after --until')
  let transcripts: string | undefined
  if (argv.includes('--transcripts')) {
    const raw = arg('transcripts')
    if (!raw || raw.startsWith('--')) throw new UsageError('--transcripts needs a folder')
    transcripts = path.resolve(raw)
  }
  const purgeHidden = argv.includes('--purge-hidden')
  // Purging is decided from the projects one folder shows; never from a backup's.
  if (transcripts && purgeHidden) throw new UsageError('--purge-hidden cannot be used with --transcripts')
  return { since, until, transcripts, project, all, maxSessions, allowNoTerms: argv.includes('--allow-no-private-terms'), dryRun: argv.includes('--dry-run'), purgeHidden }
}

export interface IngestCliEnv {
  /** Defaults to data/private-terms.txt under the working directory. */
  termsPath?: string
  /** Called only after the private terms are loaded: nothing is read before then. */
  loadSources(opts: { transcripts?: string }): Promise<IngestSources>
  createDb(): SupabaseClient
  embedder: EmbeddingProvider
  io?: IngestIO
}

/** The whole ingest CLI. Returns the process exit code. */
export async function runIngestCli(argv: readonly string[], env: IngestCliEnv): Promise<number> {
  const io = env.io ?? consoleIO
  let args: IngestArgs
  try {
    args = parseIngestArgs(argv)
  } catch (e) {
    if (!(e instanceof UsageError)) throw e
    if (e.message) io.err(`${e.message}\n`)
    io.err(`${USAGE}\n`)
    return 1
  }

  // Before anything is read: every redact() and assertClean() depends on these terms.
  let termCount: number
  try {
    termCount = requirePrivateTerms(env.termsPath, { allowMissing: args.allowNoTerms })
  } catch (e) {
    // The message names the file path, never its contents.
    io.err(`${(e as Error).message}\n`)
    io.err('Create it from src/lib/redact/private-terms.example.txt, or pass --allow-no-private-terms.\n')
    return 1
  }
  io.err(`private terms loaded: ${termCount}${termCount === 0 ? ' (none: --allow-no-private-terms)' : ''}\n`)

  let sources: IngestSources
  try {
    sources = await env.loadSources({ transcripts: args.transcripts })
  } catch (e) {
    // The message can name a path under the home folder or quote content.
    io.err(`FAILED loading sources: ${redact(shortenHome(e instanceof Error ? e.message : String(e), os.homedir())).text}\n`)
    return 1
  }
  const { projects: detected, unreadable, hidden, hiddenNames, sharedSessionIds } = await planProjects(sources)
  if (hidden > 0) io.err(`hidden projects left out: ${hidden}\n`)
  if (sharedSessionIds > 0) io.err(`session ids shared by more than one project: ${sharedSessionIds} (stored under whichever project ran last)\n`)
  const loadErrors = sources.loadErrors ?? []
  for (const { kind, file, error } of loadErrors) {
    const line = `SKIPPED unreadable ${kind === 'note' ? 'note' : 'transcript folder'} ${file}: ${error instanceof Error ? error.message : String(error)}`
    io.err(`${redact(shortenHome(line, sources.home)).text}\n`)
  }
  for (const { file, error } of unreadable) {
    // The message names the file; the home folder in it is a person's name.
    const line = `SKIPPED unreadable transcript ${file}: ${error instanceof Error ? error.message : String(error)}`
    io.err(`${redact(shortenHome(line, sources.home)).text}\n`)
  }
  if (detected.length === 0 && hidden > 0) {
    io.err('Every project is hidden. Unhide one in the Projects panel to ingest it.\n')
    return 1
  }
  if (detected.length === 0) {
    io.err(`No Claude Code projects found in ${shortPath(sources.transcriptsRoot, sources.home)}. Run Claude Code in a project folder first.\n`)
    return 1
  }
  let projects = detected
  if (!args.all) {
    const wanted = squash(args.project!)
    projects = detected.filter((p) => p.keys.includes(wanted))
    if (projects.length === 0) {
      io.err('No project matched --project. Run with --all to ingest every project.\n')
      return 1
    }
  }

  if (args.since || args.until) io.err(`range: ${[args.since && `since ${args.since}`, args.until && `until ${args.until}`].filter(Boolean).join(' ')} (older and newer sources are skipped, not deleted)\n`)
  const db = args.dryRun ? null : env.createDb()
  const deps: IngestDeps = { db, embedder: env.embedder, gitLog: sources.gitLog, maxSessions: args.maxSessions, since: args.since, until: args.until, io }
  const summary = { projects: 0, failed: 0, pruned: 0, failures: {} as Record<string, number>, ...({} as { pruneSkipped?: Record<string, string[]> }) }
  if (unreadable.length > 0) {
    summary.failed += unreadable.length
    summary.failures['transcript:unreadable'] = unreadable.length
  }
  for (const [kind, key] of [['note', 'note:unreadable'], ['transcript-dir', 'transcript-dir:unreadable']] as const) {
    const n = loadErrors.filter((l) => l.kind === kind).length
    if (n > 0) {
      summary.failed += n
      summary.failures[key] = n
    }
  }
  // Deleting is irreversible (Claude Code drops transcripts after 30 days, so a deleted session can
  // never be ingested again): only --purge-hidden on a full, non-dry run does it.
  if (db && hiddenNames.length > 0 && args.purgeHidden && !args.since && !args.until) {
    let removed = 0
    for (const name of hiddenNames) {
      try {
        removed += await deleteProjectSources(db, name)
      } catch (e) {
        io.err(`FAILED removing hidden project rows: ${redact(e instanceof Error ? e.message : String(e)).text}\n`)
        summary.failed++
        for (const c of failureCategories(e)) summary.failures[`hidden:${c}`] = (summary.failures[`hidden:${c}`] ?? 0) + 1
      }
    }
    if (removed > 0) (summary as Record<string, unknown>).hiddenRemoved = removed
  } else if (db && hiddenNames.length > 0) {
    const found = await db.from('sources').select('project').in('project', hiddenNames)
    const stillStored = new Set((found.data as { project: string }[] | null)?.map((r) => r.project)).size
    if (stillStored > 0) io.err(`hidden projects still stored: ${stillStored} (pass --purge-hidden on a full run to delete them)\n`)
  }
  const prefetched = prefetchGitLogs(projects, sources.gitLog, { since: args.since, until: args.until && `${args.until} 23:59:59` })
  deps.gitLog = prefetched
  for (const project of projects) {
    try {
      const t = await ingestProject(project, deps)
      summary.pruned += t.pruned
      if (t.pruneSkipped.length > 0) {
        ;(summary.pruneSkipped ??= {})[project.name] = t.pruneSkipped
        io.err(`${project.name}: kept stored ${t.pruneSkipped.join(' and ')} (source not read, nothing pruned)\n`)
      }
      summary.failed += t.failed
      for (const [k, v] of Object.entries(t.failures)) summary.failures[k] = (summary.failures[k] ?? 0) + v
      summary.projects++
    } catch (e) {
      // Reading transcripts, git or notes blew up for this project; keep going with the rest.
      // The message only, redacted: it can quote transcript text.
      io.err(`FAILED ${project.name}: ${redact(e instanceof Error ? e.message : String(e)).text}\n`)
      summary.failed++
      for (const c of failureCategories(e)) summary.failures[`project:${c}`] = (summary.failures[`project:${c}`] ?? 0) + 1
    }
  }
  io.out(JSON.stringify({ summary }))
  return summary.failed > 0 ? 1 : 0
}
