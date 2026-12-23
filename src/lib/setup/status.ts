import { existsSync } from 'node:fs'
import path from 'node:path'
import { getAnthropicKeySource } from '@/lib/rag/card'
import type { HistoryProbe, SetupStatus } from './contract'
import { probeHistory } from './history'
import { loadSettings } from './settings'
import { readTerms } from './terms'

export interface StatusDeps {
  history?: () => Promise<HistoryProbe>
  keySource?: () => ReturnType<typeof getAnthropicKeySource>
  statsFile?: string
  termsFile?: string
  settingsFile?: string
}

async function soft<T>(work: () => Promise<T> | T, fallback: T): Promise<T> {
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise<T>((resolve) => setTimeout(() => resolve(fallback), 4000).unref()),
    ])
  } catch {
    return fallback
  }
}

export async function getSetupStatus(deps: StatusDeps = {}): Promise<SetupStatus> {
  const history = await soft(deps.history ?? probeHistory, { sessions: 0, sessionsSince: null, sessionsUntil: null, retentionDays: null } as HistoryProbe)
  const termsRead = await soft(() => readTerms({ file: deps.termsFile }), { state: 'missing' as const, count: 0, terms: [] as string[] })
  const source = await soft(deps.keySource ?? getAnthropicKeySource, undefined)
  const stats = await soft(() => existsSync(deps.statsFile ?? path.join(process.cwd(), 'data', 'stats.json')), false)
  return {
    history,
    terms: { state: termsRead.state, count: termsRead.count },
    key: { present: source !== undefined, source: source ?? null },
    settings: loadSettings(deps.settingsFile),
    data: { stats },
    complete: stats,
  }
}
