import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { isAutomatedSession, listTranscripts } from '@/lib/ingest/transcripts'
import type { HistoryProbe } from './contract'

export interface HistoryDeps {
  transcriptsRoot?: string
  claudeSettingsFile?: string
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Timestamp of the first record that has one. Reads only the head of the file and keeps no text. */
async function firstTimestamp(file: string): Promise<Date | undefined> {
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
  try {
    for await (const raw of rl) {
      if (!raw.includes('"timestamp"')) continue
      try {
        const ts = (JSON.parse(raw) as { timestamp?: unknown }).timestamp
        const d = typeof ts === 'string' ? new Date(ts) : undefined
        if (d && !Number.isNaN(d.getTime())) return d
      } catch {
        // partial or junk line: keep looking
      }
    }
    return undefined
  } finally {
    rl.close()
  }
}

async function retentionDays(file: string): Promise<number | null> {
  try {
    const v = (JSON.parse(await readFile(file, 'utf8')) as { cleanupPeriodDays?: unknown }).cleanupPeriodDays
    return typeof v === 'number' && Number.isFinite(v) ? v : null
  } catch {
    return null
  }
}

export async function probeHistory(deps: HistoryDeps = {}): Promise<HistoryProbe> {
  const retention = retentionDays(deps.claudeSettingsFile ?? path.join(os.homedir(), '.claude', 'settings.json'))
  let files: string[] = []
  try {
    files = await listTranscripts(deps.transcriptsRoot, { includeSubagents: false })
  } catch {
    files = []
  }
  let sessions = 0
  let first: Date | undefined
  let last: Date | undefined
  const BATCH = 16
  for (let i = 0; i < files.length; i += BATCH) {
    await Promise.all(
      files.slice(i, i + BATCH).map(async (file) => {
        try {
          if (await isAutomatedSession(file)) return
          const start = await firstTimestamp(file)
          if (!start) return
          const end = (await stat(file)).mtime
          sessions++
          if (!first || start < first) first = start
          if (!last || end > last) last = end
        } catch {
          // unreadable file: leave it out
        }
      }),
    )
  }
  return {
    sessions,
    sessionsSince: first ? ymd(first) : null,
    sessionsUntil: last ? ymd(last) : null,
    retentionDays: await retention,
  }
}
