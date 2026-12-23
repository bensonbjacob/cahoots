import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GitCommit, MessageKind, TranscriptMessage } from '../types'
import {
  busiestDay,
  computeStats,
  dropAutomated,
  latestNight,
  localParts,
  longestSession,
  longestStreak,
  perProject,
  sessionsArePartial,
  systemTimeZone,
  topTools,
  totalPrompts,
} from './index'

function msg(
  timestamp: string,
  over: Partial<TranscriptMessage> & { kind?: MessageKind } = {},
): TranscriptMessage {
  return {
    sessionId: 's1',
    project: 'Alpha',
    cwd: '/x/Developer/Alpha',
    timestamp,
    role: 'user',
    kind: 'prompt',
    text: '',
    sourcePath: '/f.jsonl',
    line: 1,
    ...over,
  }
}

function commit(authorDate: string, repo = 'Alpha'): GitCommit {
  return { repo, hash: authorDate, authorDate, subject: '', body: '', filesChanged: 1, insertions: 1, deletions: 0 }
}

const MIN = 60_000

describe('localParts', () => {
  it('converts to the given IANA zone', () => {
    expect(localParts('2026-09-02T03:30:00Z', 'America/New_York')).toEqual({ date: '2026-09-01', minutes: 23 * 60 + 30 })
    expect(localParts('2026-09-02T04:30:00Z', 'UTC')).toEqual({ date: '2026-09-02', minutes: 4 * 60 + 30 })
  })

  it('handles offsets in git dates', () => {
    expect(localParts('2026-09-01T23:30:00-04:00', 'America/New_York')).toEqual({ date: '2026-09-01', minutes: 1410 })
  })
})

describe('perProject', () => {
  it('counts sessions, prompts, messages and commits per project', () => {
    const messages = [
      msg('2026-09-01T10:00:00Z'),
      msg('2026-09-01T10:01:00Z', { kind: 'text', role: 'assistant' }),
      msg('2026-09-02T10:00:00Z', { sessionId: 's2' }),
      msg('2026-09-02T10:00:00Z', { sessionId: 's3', project: 'Beta' }),
    ]
    const commits = [commit('2026-09-01T12:00:00Z'), commit('2026-09-01T12:00:00Z', 'Gamma')]
    expect(perProject(messages, commits)).toEqual([
      { project: 'Alpha', sessions: 2, prompts: 2, messages: 3, commits: 1 },
      { project: 'Beta', sessions: 1, prompts: 1, messages: 1, commits: 0 },
      { project: 'Gamma', sessions: 0, prompts: 0, messages: 0, commits: 1 },
    ])
  })
})

describe('busiestDay', () => {
  it('picks the local date with most messages + commits', () => {
    const messages = [
      // 2026-09-02 02:00Z is still Sep 1 in New York
      msg('2026-09-02T02:00:00Z'),
      msg('2026-09-02T02:10:00Z'),
      msg('2026-09-02T14:00:00Z'),
    ]
    const commits = [commit('2026-09-02T15:00:00Z'), commit('2026-09-02T16:00:00Z')]
    expect(busiestDay(messages, commits, 'America/New_York')).toEqual({
      date: '2026-09-02',
      messages: 1,
      commits: 2,
      total: 3,
    })
    expect(busiestDay(messages, [], 'America/New_York')?.date).toBe('2026-09-01')
  })

  it('returns null with no activity', () => {
    expect(busiestDay([], [], 'UTC')).toBeNull()
  })
})

describe('latestNight', () => {
  it('ranks after-midnight (00:00-05:00) later than 23:00', () => {
    const messages = [msg('2026-09-02T03:00:00Z' /* 23:00 EDT */, { project: 'Alpha' })]
    const commits = [commit('2026-09-03T01:15:00-04:00', 'Beta')]
    expect(latestNight(messages, commits, 'America/New_York')).toEqual({
      date: '2026-09-03',
      localTime: '01:15',
      timestamp: '2026-09-03T01:15:00-04:00',
      project: 'Beta',
      source: 'commit',
    })
  })

  it('treats 05:00 as early morning, not late night', () => {
    const messages = [msg('2026-09-02T09:00:00Z' /* 05:00 */), msg('2026-09-02T08:59:00Z' /* 04:59 */)]
    expect(latestNight(messages, [], 'America/New_York')?.localTime).toBe('04:59')
  })
})

describe('longestSession', () => {
  it('reports wall span and active time with idle gaps capped at 30 min', () => {
    const t0 = Date.parse('2026-09-01T10:00:00Z')
    const at = (m: number) => new Date(t0 + m * MIN).toISOString()
    const messages = [
      // s1: 0, 10, then a 5h forgotten-tab gap, then 310 -> wall 310m, active 10 + 30 = 40m
      msg(at(310)),
      msg(at(0)),
      msg(at(10)),
      // s2: steady 0..60 every 20 min -> wall 60, active 60
      msg(at(0), { sessionId: 's2', project: 'Beta' }),
      msg(at(20), { sessionId: 's2', project: 'Beta' }),
      msg(at(40), { sessionId: 's2', project: 'Beta' }),
      msg(at(60), { sessionId: 's2', project: 'Beta' }),
    ]
    expect(longestSession(messages)).toEqual({
      sessionId: 's2',
      project: 'Beta',
      start: at(0),
      end: at(60),
      wallMs: 60 * MIN,
      activeMs: 60 * MIN,
    })
    const s1Only = longestSession(messages.filter((m) => m.sessionId === 's1'))
    expect(s1Only).toMatchObject({ wallMs: 310 * MIN, activeMs: 40 * MIN })
  })

  it('returns null with no messages', () => {
    expect(longestSession([])).toBeNull()
  })
})

describe('totalPrompts and topTools', () => {
  it('counts prompts and ranks tool_use names', () => {
    const messages = [
      msg('2026-09-01T10:00:00Z'),
      msg('2026-09-01T10:00:01Z', { kind: 'tool_use', toolName: 'Bash' }),
      msg('2026-09-01T10:00:02Z', { kind: 'tool_result', toolName: 'Bash' }),
      msg('2026-09-01T10:00:03Z', { kind: 'tool_use', toolName: 'Read' }),
      msg('2026-09-01T10:00:04Z', { kind: 'tool_use', toolName: 'Bash' }),
    ]
    expect(totalPrompts(messages)).toBe(1)
    expect(topTools(messages)).toEqual([
      { name: 'Bash', count: 2 },
      { name: 'Read', count: 1 },
    ])
    expect(topTools(messages, 1)).toEqual([{ name: 'Bash', count: 2 }])
  })
})

describe('longestStreak', () => {
  it('finds the longest run of consecutive local active days', () => {
    const messages = [
      msg('2026-09-01T14:00:00Z'),
      msg('2026-09-02T14:00:00Z'),
      msg('2026-09-05T14:00:00Z'),
      msg('2026-09-30T14:00:00Z'),
    ]
    const commits = [commit('2026-09-06T12:00:00-04:00'), commit('2026-10-01T12:00:00-04:00'), commit('2026-10-02T12:00:00-04:00')]
    expect(longestStreak(messages, commits, 'America/New_York')).toEqual({
      days: 3,
      start: '2026-09-30',
      end: '2026-10-02',
    })
  })

  it('returns null with no activity', () => {
    expect(longestStreak([], [], 'UTC')).toBeNull()
  })
})

describe('systemTimeZone', () => {
  it('uses the detected zone', () => {
    expect(systemTimeZone(() => 'Europe/Berlin')).toBe('Europe/Berlin')
  })

  it.each([undefined, '', 'Not/A_Zone'])('falls back to UTC for %j', (zone) => {
    expect(systemTimeZone(() => zone)).toBe('UTC')
  })

  it('reads the real zone from Intl by default', () => {
    const real = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(systemTimeZone()).toBe(real || 'UTC')
  })
})

describe('computeStats', () => {
  afterEach(() => vi.restoreAllMocks())

  it("defaults to the computer's time zone", () => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...real.call(this), timeZone: 'Asia/Tokyo' }
    })
    const s = computeStats([msg('2026-09-01T16:30:00Z')], [])
    expect(s.timeZone).toBe('Asia/Tokyo')
    expect(s.latestNight?.localTime).toBe('01:30')
  })

  it('an explicit time zone wins over the computer\'s', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: 'Asia/Tokyo' } as Intl.ResolvedDateTimeFormatOptions)
    expect(computeStats([msg('2026-09-02T03:30:00Z')], [], { timeZone: 'America/New_York' }).timeZone).toBe('America/New_York')
  })

  it('bundles every stat', () => {
    const s = computeStats([msg('2026-09-02T03:30:00Z')], [], { timeZone: 'America/New_York' })
    expect(s.timeZone).toBe('America/New_York')
    expect(s.totals).toEqual({ projects: 1, sessions: 1, messages: 1, prompts: 1, commits: 0, activeDays: 1, automatedSessions: 0 })
    expect(s.busiestDay?.date).toBe('2026-09-01')
    expect(s.latestNight?.localTime).toBe('23:30')
    expect(s.longestStreak?.days).toBe(1)
    expect(s.range).toEqual({ start: '2026-09-01', end: '2026-09-01' })
  })

  it('range spans the first to the last local day with any message or commit', () => {
    const s = computeStats([msg('2026-09-02T03:30:00Z'), msg('2026-10-20T14:00:00Z')], [], { timeZone: 'America/New_York' })
    expect(s.range).toEqual({ start: '2026-09-01', end: '2026-10-20' })
    expect(computeStats([], []).range).toBeNull()
  })

  it('sessionsSince is the first local day with a session message', () => {
    const s = computeStats([msg('2026-10-20T14:00:00Z'), msg('2026-09-02T03:30:00Z')], [], { timeZone: 'America/New_York' })
    expect(s.sessionsSince).toBe('2026-09-01')
    expect(computeStats([], []).sessionsSince).toBeNull()
  })
})

describe('sessionsArePartial', () => {
  const totals = { projects: 1, sessions: 3, messages: 9, prompts: 3, commits: 40, activeDays: 5, automatedSessions: 0 }
  const range = { start: '2026-01-05', end: '2026-11-19' }

  it('is true when sessions start more than a month after the commits do', () => {
    expect(sessionsArePartial({ totals, range, sessionsSince: '2026-10-06' })).toBe(true)
  })

  it('is false when both start together, with no commits, or in older stats files', () => {
    expect(sessionsArePartial({ totals, range, sessionsSince: '2026-01-20' })).toBe(false)
    expect(sessionsArePartial({ totals: { ...totals, commits: 0 }, range, sessionsSince: '2026-10-06' })).toBe(false)
    expect(sessionsArePartial({ totals, range })).toBe(false)
    expect(sessionsArePartial({ totals, range: null, sessionsSince: null })).toBe(false)
  })
})

describe('no-project sessions', () => {
  it('perProject leaves out "(no project)" but totals still count its sessions', () => {
    const messages = [msg('2026-09-01T10:00:00Z'), msg('2026-09-01T11:00:00Z', { sessionId: 'root', project: '(no project)' })]
    expect(perProject(messages, []).map((p) => p.project)).toEqual(['Alpha'])
    const stats = computeStats(messages, [], { timeZone: 'UTC' })
    expect(stats.totals.projects).toBe(1)
    expect(stats.totals.sessions).toBe(2)
  })
})

describe('automated sessions', () => {
  const messages = [
    msg('2026-09-01T10:00:00Z', { entrypoint: 'cli' }),
    msg('2026-09-01T11:00:00Z', { sessionId: 'bot', entrypoint: 'sdk-py' }),
    msg('2026-09-01T11:01:00Z', { sessionId: 'bot', kind: 'text', role: 'assistant', entrypoint: 'sdk-py' }),
    msg('2026-09-01T12:00:00Z', { sessionId: 'old' }),
  ]

  it('dropAutomated removes whole sessions whose first message has an sdk entrypoint', () => {
    expect(dropAutomated(messages).map((m) => m.sessionId)).toEqual(['s1', 'old'])
  })

  it('computeStats excludes them by default and counts them as automatedSessions', () => {
    const stats = computeStats(messages, [], { timeZone: 'UTC' })
    expect(stats.totals.sessions).toBe(2)
    expect(stats.totals.messages).toBe(2)
    expect(stats.totals.automatedSessions).toBe(1)
  })

  it('computeStats keeps them with includeAutomated', () => {
    const stats = computeStats(messages, [], { timeZone: 'UTC', includeAutomated: true })
    expect(stats.totals.sessions).toBe(3)
    expect(stats.totals.messages).toBe(4)
  })
})
