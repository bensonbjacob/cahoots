import { stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readGitLog } from '../ingest/git'
import { isAutomatedSession, listTranscripts, readTranscript } from '../ingest/transcripts'
import { type DetectedProject, type ProjectEdits, resolveProjects } from '../projects/catalog'
import { createDetector, type Detection, isVaultProject, realDeps, resolveNotesRoots } from '../projects/detect'
import { loadEdits } from '../projects/files'
import { NO_PROJECT, type GitCommit, type TranscriptMessage } from '../types'
import { computeStats, systemTimeZone, type Stats } from './index'
import { localDayStart } from '../dates/range'

export interface BuildOptions {
  /** Drop transcripts and commits before this date (anything Date.parse and `git --since` accept). */
  since?: string
  tz?: string
  /** Count automated (sdk-*) sessions like any other. */
  includeAutomated?: boolean
  /** Read subagent transcripts too. */
  includeSubagents?: boolean
  /** Only this project, by final display name (case and punctuation ignored). */
  project?: string
  /** Defaults to data/projects.json under root. */
  edits?: ProjectEdits
  root?: string
  /** Test seams. */
  transcriptsRoot?: string
  detect?: (cwd: string) => Detection | null
  readGitLog?: typeof readGitLog
  home?: string
}

export interface BuildResult {
  stats: Stats
  /** Every detected project, before edits. */
  catalog: DetectedProject[]
  /** Transcripts skipped because they could not be read. */
  unreadable: number
  /** Folder names whose git log failed; their commits are missing from the stats. */
  gitFailed: string[]
}

const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

type Found = Detection & { sessions: Set<string>; lastActive: number }

/**
 * Plain stats for local Claude Code history and the git repos it ran in. Each session belongs to
 * the project detected from its first working directory; commits come from the detected repos
 * that still exist. The user's edits (data/projects.json) then drop hidden projects and put every
 * name in display form. Notes aren't read here: ingest owns them (and edits.notesRoots).
 *
 * Message text and commit subjects are blanked as soon as they are read.
 */
export async function buildStats(opts: BuildOptions = {}): Promise<BuildResult> {
  const sinceMs = opts.since ? localDayStart(opts.since) : -Infinity
  if (Number.isNaN(sinceMs)) throw new Error(`Invalid since: ${opts.since}`)
  const includeAutomated = opts.includeAutomated ?? false
  const gitLog = opts.readGitLog ?? readGitLog
  const home = opts.home ?? os.homedir()
  const edits = opts.edits ?? (await loadEdits(opts.root))
  const notesRoots = resolveNotesRoots(edits.notesRoots, home)
  const detect = opts.detect ?? createDetector({ ...realDeps(), home, notesRoots })

  const found = new Map<string, Found>()
  const projectOf = new Map<TranscriptMessage, string>()
  const messages: TranscriptMessage[] = []
  let skippedAutomated = 0
  let unreadable = 0
  const gitFailed: string[] = []

  const files = await listTranscripts(opts.transcriptsRoot, { includeSubagents: opts.includeSubagents ?? false })
  let next = 0
  const register = (d: Detection) => {
    let f = found.get(d.id)
    if (!f) found.set(d.id, (f = { ...d, sessions: new Set(), lastActive: -Infinity }))
    return f
  }
  async function worker() {
    while (next < files.length) {
      const file = files[next++]
      try {
        const old = (await stat(file)).mtimeMs < sinceMs
        if (!includeAutomated && (await isAutomatedSession(file))) {
          if (!old) skippedAutomated++
          continue
        }
        const own: TranscriptMessage[] = []
        let cwd = ''
        for await (const m of readTranscript(file, { includeAutomated })) {
          if (!cwd && m.cwd) cwd = m.cwd
          // Before the window: only the folder is needed, for numbering.
          if (old) {
            if (cwd) break
            continue
          }
          if (Date.parse(m.timestamp) < sinceMs) continue
          own.push({ ...m, text: '', cwd: '' })
        }
        const d = detect(cwd)
        if (d) register(d)
        for (const m of own) {
          messages.push(m)
          if (!d) continue
          const f = register(d)
          f.sessions.add(m.sessionId)
          f.lastActive = Math.max(f.lastActive, Date.parse(m.timestamp))
          projectOf.set(m, d.id)
        }
      } catch {
        unreadable++
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))

  const alias = foldVaultProjects(found, notesRoots)

  const commitsById = new Map<string, GitCommit[]>()
  await Promise.all(
    [...found.values()]
      .filter((f) => f.git && f.exists)
      .map(async (f) => {
        const log = await gitLog(f.id, { since: opts.since, numstat: false, messages: false }).catch(() => {
          gitFailed.push(path.basename(f.id))
          return [] as GitCommit[]
        })
        commitsById.set(f.id, log.map((c) => ({ ...c, subject: '', body: '' })))
      }),
  )

  const catalog: DetectedProject[] = [...found.values()]
    .map((f) => ({
      id: f.id,
      folderName: path.basename(f.id),
      sessions: f.sessions.size,
      commits: commitsById.get(f.id)?.length ?? 0,
      lastActive: Number.isFinite(f.lastActive) ? new Date(f.lastActive).toISOString() : null,
      git: f.git,
      exists: f.exists,
    }))
    .sort((a, b) => b.sessions + b.commits - (a.sessions + a.commits) || a.id.localeCompare(b.id))

  const resolved = resolveProjects(catalog, edits)
  const wanted = opts.project ? fold(opts.project) : undefined
  const keep = (name: string) => !wanted || fold(name) === wanted

  const finalMessages: TranscriptMessage[] = []
  for (const m of messages) {
    const id = projectOf.get(m)
    const r = id === undefined ? undefined : resolved.get(alias.get(id) ?? id)
    if (r?.hidden) continue
    const project = r?.name ?? NO_PROJECT
    if (keep(project)) finalMessages.push({ ...m, project })
  }
  const finalCommits: GitCommit[] = []
  for (const [id, log] of commitsById) {
    const r = resolved.get(id)!
    if (r.hidden || !keep(r.name)) continue
    for (const c of log) finalCommits.push({ ...c, repo: r.name })
  }

  const stats = computeStats(finalMessages, finalCommits, { timeZone: opts.tz ?? systemTimeZone(), includeAutomated })
  if (!includeAutomated) stats.totals.automatedSessions = skippedAutomated
  return { stats, catalog, unreadable, gitFailed: gitFailed.sort() }
}

/**
 * Sessions run in a notes project folder (`<notes root>/X`) count toward the detected
 * project whose folder name matches X ignoring case and punctuation ("Tide Pools" ->
 * Tide-Pools). Folded entries leave `found`; the returned map points each one at its target.
 */
function foldVaultProjects(found: Map<string, Found>, notesRoots: readonly string[]): Map<string, string> {
  const byName = new Map<string, Found>()
  for (const f of found.values()) {
    if (!isVaultProject(f.id, notesRoots)) byName.set(fold(path.basename(f.id)), f)
  }
  const alias = new Map<string, string>()
  for (const f of [...found.values()]) {
    if (!isVaultProject(f.id, notesRoots)) continue
    const target = byName.get(fold(path.basename(f.id)))
    if (!target) continue
    for (const s of f.sessions) target.sessions.add(s)
    target.lastActive = Math.max(target.lastActive, f.lastActive)
    found.delete(f.id)
    alias.set(f.id, target.id)
  }
  return alias
}
