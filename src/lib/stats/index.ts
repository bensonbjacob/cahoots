import { NO_PROJECT, type GitCommit, type TranscriptMessage } from '../types'

/**
 * The computer's own zone, so days and nights match the user's clock. `detect` is injectable for
 * tests; an empty or unknown zone falls back to UTC.
 */
export function systemTimeZone(detect: () => string | undefined = () => Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  const zone = detect()
  if (!zone) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    return 'UTC'
  }
}

export const DEFAULT_IDLE_CAP_MINUTES = 30
/** Local minutes-of-day before this count as the previous night (00:00-04:59 is "late"). */
const NIGHT_ENDS_MINUTES = 5 * 60
const DAY_MS = 86_400_000

export interface LocalParts {
  /** Local calendar date, YYYY-MM-DD. */
  date: string
  /** Minutes since local midnight. */
  minutes: number
}

// formatToParts is slow; every real-world zone offset is a whole minute, so cache per epoch minute.
const zoneCache = new Map<string, { fmt: Intl.DateTimeFormat; byMinute: Map<number, LocalParts> }>()

export function localParts(iso: string, timeZone = systemTimeZone()): LocalParts {
  let zone = zoneCache.get(timeZone)
  if (!zone) {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    zone = { fmt, byMinute: new Map() }
    zoneCache.set(timeZone, zone)
  }
  const minuteKey = Math.floor(Date.parse(iso) / 60_000)
  const hit = zone.byMinute.get(minuteKey)
  if (hit) return hit
  const p: Record<string, string> = {}
  for (const part of zone.fmt.formatToParts(new Date(minuteKey * 60_000))) p[part.type] = part.value
  const parts = { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) }
  zone.byMinute.set(minuteKey, parts)
  return parts
}

export interface ProjectStats {
  project: string
  sessions: number
  prompts: number
  messages: number
  commits: number
}

/**
 * Sorted by sessions + commits, then name. Commits are keyed by repo folder name.
 * Sessions with no project (launched from home, ~/Developer, the vault root) are left out.
 */
export function perProject(messages: TranscriptMessage[], commits: GitCommit[]): ProjectStats[] {
  const map = new Map<string, ProjectStats & { sessionIds: Set<string> }>()
  const get = (project: string) => {
    let s = map.get(project)
    if (!s) {
      s = { project, sessions: 0, prompts: 0, messages: 0, commits: 0, sessionIds: new Set() }
      map.set(project, s)
    }
    return s
  }
  for (const m of messages) {
    if (m.project === NO_PROJECT) continue
    const s = get(m.project)
    s.messages++
    if (m.kind === 'prompt') s.prompts++
    s.sessionIds.add(m.sessionId)
  }
  for (const c of commits) get(c.repo).commits++
  return [...map.values()]
    .map(({ sessionIds, ...s }) => ({ ...s, sessions: sessionIds.size }))
    .sort((a, b) => b.sessions + b.commits - (a.sessions + a.commits) || a.project.localeCompare(b.project))
}

export interface BusiestDay {
  date: string
  messages: number
  commits: number
  total: number
}

/** Local date with the most transcript messages + commits. Ties go to the earlier date. */
export function busiestDay(
  messages: TranscriptMessage[],
  commits: GitCommit[],
  timeZone = systemTimeZone(),
): BusiestDay | null {
  const days = new Map<string, BusiestDay>()
  const get = (date: string) => {
    let d = days.get(date)
    if (!d) days.set(date, (d = { date, messages: 0, commits: 0, total: 0 }))
    return d
  }
  for (const m of messages) {
    const d = get(localParts(m.timestamp, timeZone).date)
    d.messages++
    d.total++
  }
  for (const c of commits) {
    const d = get(localParts(c.authorDate, timeZone).date)
    d.commits++
    d.total++
  }
  let best: BusiestDay | null = null
  for (const d of days.values()) {
    if (!best || d.total > best.total || (d.total === best.total && d.date < best.date)) best = d
  }
  return best
}

export interface LatestNight {
  /** Local calendar date of the activity itself (after midnight, that's the next day). */
  date: string
  /** Local HH:MM. */
  localTime: string
  timestamp: string
  project: string
  source: 'transcript' | 'commit'
}

/**
 * Latest local clock time of any activity. The "day" is taken to end at 05:00, so 01:15 beats
 * 23:00 and 04:59 is the latest possible.
 */
export function latestNight(
  messages: TranscriptMessage[],
  commits: GitCommit[],
  timeZone = systemTimeZone(),
): LatestNight | null {
  type Candidate = { rank: number; parts: LocalParts; timestamp: string; project: string; source: LatestNight['source'] }
  const pick = (best: Candidate | null, timestamp: string, project: string, source: LatestNight['source']) => {
    const parts = localParts(timestamp, timeZone)
    const rank = (parts.minutes - NIGHT_ENDS_MINUTES + 1440) % 1440
    return !best || rank > best.rank ? { rank, parts, timestamp, project, source } : best
  }
  let best: Candidate | null = null
  for (const m of messages) best = pick(best, m.timestamp, m.project, 'transcript')
  for (const c of commits) best = pick(best, c.authorDate, c.repo, 'commit')
  if (!best) return null
  const { parts, timestamp, project, source } = best
  const hh = String(Math.floor(parts.minutes / 60)).padStart(2, '0')
  const mm = String(parts.minutes % 60).padStart(2, '0')
  return { date: parts.date, localTime: `${hh}:${mm}`, timestamp, project, source }
}

export interface LongestSession {
  sessionId: string
  project: string
  start: string
  end: string
  /** First to last timestamp. */
  wallMs: number
  /** Sum of gaps between consecutive records, each gap capped at idleCapMinutes. */
  activeMs: number
}

/**
 * Longest session by active time. Gaps between consecutive records count up to the idle cap
 * (default 30 min), so a tab left open overnight adds at most one cap's worth.
 */
export function longestSession(
  messages: TranscriptMessage[],
  idleCapMinutes = DEFAULT_IDLE_CAP_MINUTES,
): LongestSession | null {
  const cap = idleCapMinutes * 60_000
  const sessions = new Map<string, { project: string; times: number[] }>()
  for (const m of messages) {
    let s = sessions.get(m.sessionId)
    if (!s) sessions.set(m.sessionId, (s = { project: m.project, times: [] }))
    s.times.push(Date.parse(m.timestamp))
  }
  let best: LongestSession | null = null
  for (const [sessionId, { project, times }] of sessions) {
    times.sort((a, b) => a - b)
    let activeMs = 0
    for (let i = 1; i < times.length; i++) activeMs += Math.min(times[i] - times[i - 1], cap)
    const wallMs = times[times.length - 1] - times[0]
    if (!best || activeMs > best.activeMs || (activeMs === best.activeMs && wallMs > best.wallMs)) {
      best = {
        sessionId,
        project,
        start: new Date(times[0]).toISOString(),
        end: new Date(times[times.length - 1]).toISOString(),
        wallMs,
        activeMs,
      }
    }
  }
  return best
}

export function totalPrompts(messages: TranscriptMessage[]): number {
  let n = 0
  for (const m of messages) if (m.kind === 'prompt') n++
  return n
}

export function topTools(messages: TranscriptMessage[], limit = 10): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const m of messages) {
    if (m.kind === 'tool_use' && m.toolName) counts.set(m.toolName, (counts.get(m.toolName) ?? 0) + 1)
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit)
}

export interface Streak {
  days: number
  start: string
  end: string
}

function activeDates(messages: TranscriptMessage[], commits: GitCommit[], timeZone: string): string[] {
  const set = new Set<string>()
  for (const m of messages) set.add(localParts(m.timestamp, timeZone).date)
  for (const c of commits) set.add(localParts(c.authorDate, timeZone).date)
  return [...set].sort()
}

/** Longest run of consecutive local calendar days with any message or commit. */
export function longestStreak(
  messages: TranscriptMessage[],
  commits: GitCommit[],
  timeZone = systemTimeZone(),
): Streak | null {
  const dates = activeDates(messages, commits, timeZone)
  if (dates.length === 0) return null
  // Plain calendar dates parsed as UTC midnight are exactly DAY_MS apart; no DST involved.
  const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / DAY_MS
  let best: Streak = { days: 1, start: dates[0], end: dates[0] }
  let runStart = 0
  for (let i = 1; i <= dates.length; i++) {
    if (i < dates.length && dayNum(dates[i]) - dayNum(dates[i - 1]) === 1) continue
    const days = i - runStart
    if (days > best.days) best = { days, start: dates[runStart], end: dates[i - 1] }
    runStart = i
  }
  return best
}

/**
 * Drops every message of sessions whose first message has an `sdk-*` entrypoint (automated
 * pipelines such as bot security reviews). Sessions without entrypoint info are kept.
 */
export function dropAutomated(messages: TranscriptMessage[]): TranscriptMessage[] {
  const automated = automatedSessionIds(messages)
  return automated.size ? messages.filter((m) => !automated.has(m.sessionId)) : messages
}

function automatedSessionIds(messages: TranscriptMessage[]): Set<string> {
  const first = new Map<string, TranscriptMessage>()
  for (const m of messages) {
    const prev = first.get(m.sessionId)
    if (!prev || m.timestamp < prev.timestamp) first.set(m.sessionId, m)
  }
  const out = new Set<string>()
  for (const [id, m] of first) if (m.entrypoint?.startsWith('sdk')) out.add(id)
  return out
}

/** Sessions reach back this many days less than commits before the two stop being shown side by side. */
const PARTIAL_SESSIONS_DAYS = 31

/**
 * True when the session history starts well after the commits do: Claude Code deletes old
 * transcripts, so a session count next to a full year of commits would undercount the year.
 */
export function sessionsArePartial(stats: Pick<Stats, 'range' | 'sessionsSince' | 'totals'>): boolean {
  if (!stats.range || !stats.sessionsSince || stats.totals.commits === 0) return false
  const gap = (Date.parse(`${stats.sessionsSince}T00:00:00Z`) - Date.parse(`${stats.range.start}T00:00:00Z`)) / DAY_MS
  return gap > PARTIAL_SESSIONS_DAYS
}

export interface Stats {
  timeZone: string
  totals: {
    projects: number
    sessions: number
    messages: number
    prompts: number
    commits: number
    activeDays: number
    /** Automated (sdk-*) sessions seen; excluded from every other number unless includeAutomated. */
    automatedSessions: number
  }
  projects: ProjectStats[]
  busiestDay: BusiestDay | null
  latestNight: LatestNight | null
  longestSession: LongestSession | null
  topTools: { name: string; count: number }[]
  longestStreak: Streak | null
  /** First and last local date (YYYY-MM-DD) with any message or commit. Absent in older stats files. */
  range?: { start: string; end: string } | null
  /** First local date (YYYY-MM-DD) with any session message; null without sessions. Absent in older stats files. */
  sessionsSince?: string | null
}

export function computeStats(
  messages: TranscriptMessage[],
  commits: GitCommit[],
  opts: { timeZone?: string; idleCapMinutes?: number; topToolsLimit?: number; includeAutomated?: boolean } = {},
): Stats {
  const timeZone = opts.timeZone ?? systemTimeZone()
  const automatedSessions = automatedSessionIds(messages).size
  if (!opts.includeAutomated) messages = dropAutomated(messages)
  const projects = perProject(messages, commits)
  const days = activeDates(messages, commits, timeZone)
  return {
    timeZone,
    totals: {
      projects: projects.length,
      sessions: new Set(messages.map((m) => m.sessionId)).size,
      messages: messages.length,
      prompts: totalPrompts(messages),
      commits: commits.length,
      activeDays: days.length,
      automatedSessions,
    },
    projects,
    busiestDay: busiestDay(messages, commits, timeZone),
    latestNight: latestNight(messages, commits, timeZone),
    longestSession: longestSession(messages, opts.idleCapMinutes),
    topTools: topTools(messages, opts.topToolsLimit),
    longestStreak: longestStreak(messages, commits, timeZone),
    range: days.length ? { start: days[0], end: days[days.length - 1] } : null,
    sessionsSince: activeDates(messages, [], timeZone)[0] ?? null,
  }
}
