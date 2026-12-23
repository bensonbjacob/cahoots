// First-run setup: the shapes shared by the setup library, its API routes and the screens.
// Types and pure helpers only, so client components can import this file.
import type { CardModel } from '@/lib/rag/card'

/** Which period the first run builds cards for. */
export type RangePreset = 'year' | 'month' | 'all'

export interface SetupSettings {
  model: CardModel
  range: RangePreset
  /** The user said they have no private terms to add; ingest then runs with --allow-no-private-terms. */
  noPrivateTerms: boolean
}

/** What is on disk, measured without reading message text. Dates are local YYYY-MM-DD. */
export interface HistoryProbe {
  /** Sessions a person ran (automated sdk-* sessions left out). */
  sessions: number
  sessionsSince: string | null
  sessionsUntil: string | null
  /** `cleanupPeriodDays` from ~/.claude/settings.json; null when unset (Claude Code's default is 30). */
  retentionDays: number | null
}

export type KeySource = 'env' | 'secrets-file' | 'keychain' | 'file'

export interface SetupStatus {
  history: HistoryProbe
  terms: { state: 'missing' | 'ok' | 'invalid'; count: number }
  key: { present: boolean; source: KeySource | null }
  settings: SetupSettings
  data: { stats: boolean }
  /** True once data/stats.json exists: the montage can open. */
  complete: boolean
}

export type StepId = 'stats' | 'cards'
export type StepState = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export interface StepProgress {
  id: StepId
  state: StepState
  /** One short line for the screen, e.g. "LanternFish: 14 sessions". Never transcript text. */
  detail?: string
  done?: number
  total?: number
  /** Plain words, what to do about it, and a terminal command if one fixes it. */
  error?: { message: string; fix?: string; command?: string }
}

export interface RunProgress {
  state: 'idle' | 'running' | 'done' | 'failed' | 'cancelled'
  startedAt: string | null
  finishedAt: string | null
  steps: StepProgress[]
}

/** Number cards first: they need no key and take seconds. */
export const STEP_ORDER: readonly StepId[] = ['stats', 'cards']

/** `--since` date for a preset (local calendar), or undefined for everything. */
export function sinceFor(range: RangePreset, now: Date = new Date()): string | undefined {
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  if (range === 'year') return `${now.getFullYear()}-01-01`
  if (range === 'month') return ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30))
  return undefined
}
