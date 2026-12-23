import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { GitCommit } from '../types'

const run = promisify(execFile)

// ASCII record/unit separators never appear in normal commit text, unlike |, tabs or newlines.
const RS = '\x1e'
const US = '\x1f'
const FORMAT = `${RS}%H${US}%aI${US}%s${US}%b${US}`
// Same fields, subject and body left empty: stats never reads commit text.
const BARE_FORMAT = `${RS}%H${US}%aI${US}${US}${US}`

// Git reads a bare date as that day at the current time of day, so name the time: a day starts at
// local midnight and --until keeps its whole day.
const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/
const dayStart = (d: string) => (BARE_DATE.test(d) ? `${d}T00:00:00` : d)
const dayEnd = (d: string) => (BARE_DATE.test(d) ? `${d}T23:59:59` : d)

export async function readGitLog(repoPath: string, opts: { since?: string; until?: string; numstat?: boolean; messages?: boolean } = {}): Promise<GitCommit[]> {
  // Without numstat git skips the per-commit diff, which is most of its time; counts then read 0.
  const args = ['-C', repoPath, 'log', ...(opts.numstat === false ? [] : ['--numstat']), '--no-color', '--no-renames', `--format=${opts.messages === false ? BARE_FORMAT : FORMAT}`]
  if (opts.since) args.push(`--since=${dayStart(opts.since)}`)
  if (opts.until) args.push(`--until=${dayEnd(opts.until)}`)
  try {
    const { stdout } = await run('git', args, {
      maxBuffer: 512 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C' },
    })
    return parseGitLog(stdout, path.basename(path.resolve(repoPath)))
  } catch (err) {
    // A freshly initialised repo has no HEAD yet; that's an empty history, not a failure.
    if (String((err as { stderr?: string }).stderr ?? '').includes('does not have any commits')) return []
    throw err
  }
}

export function parseGitLog(stdout: string, repo: string): GitCommit[] {
  const commits: GitCommit[] = []
  for (const record of stdout.split(RS)) {
    if (!record.trim()) continue
    const [hash, authorDate, subject, body, numstat = ''] = record.split(US)
    let filesChanged = 0
    let insertions = 0
    let deletions = 0
    for (const line of numstat.split('\n')) {
      const m = /^(\d+|-)\t(\d+|-)\t/.exec(line)
      if (!m) continue
      filesChanged++
      // Binary files report "-" for both counts.
      if (m[1] !== '-') insertions += Number(m[1])
      if (m[2] !== '-') deletions += Number(m[2])
    }
    commits.push({ repo, hash, authorDate, subject, body: body.trim(), filesChanged, insertions, deletions })
  }
  return commits
}

/** Direct subdirectories of root that are git repos (`.git` dir, or file for worktrees). */
export async function listRepos(root = path.join(os.homedir(), 'Developer')): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const repos: string[] = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const dir = path.join(root, e.name)
    if (await stat(path.join(dir, '.git')).then(() => true, () => false)) repos.push(dir)
  }
  return repos.sort()
}
