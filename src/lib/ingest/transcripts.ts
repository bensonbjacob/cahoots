import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { TranscriptMessage } from '../types'
import { projectFromCwd } from './projects'

export { projectFromCwd } from './projects'

/*
 * Claude Code transcript filter rules (derived from real ~/.claude/projects files, CLI 2.1.26x-2.1.29x).
 *
 * Each .jsonl line is one record. Only `type: "user"` and `type: "assistant"` records are read;
 * every other type is skipped (attachment, system, summary, file-history-snapshot/-delta, mode,
 * permission-mode, last-prompt, ai-title, queue-operation, cost-state, bridge-session, ...).
 *
 * user records are skipped when:
 *   - isMeta (skill bodies, injected context, caveats), isCompactSummary or
 *     isVisibleInTranscriptOnly (compaction summaries)
 * user records whose content holds tool_result blocks emit one 'tool_result' per block. The tool
 * name comes from the matching earlier tool_use id in the same file. Text is capped by capRaw.
 *
 * Any other user record is a 'prompt' only if it was typed by a human:
 *   - not isSidechain (subagent transcripts start with a prompt written by the parent agent)
 *   - origin.kind === 'human' when origin exists; else promptSource is 'typed' or 'queued' when
 *     that exists; else (older format) entrypoint is not an SDK one. SDK sessions
 *     (promptSource 'sdk', entrypoint 'sdk-*') are automated pipelines, not people.
 *   - after removing <system-reminder> blocks the text is non-empty and does not start with a
 *     harness wrapper tag (<command-name>, <command-message>, <local-command-stdout>,
 *     <local-command-caveat>, <bash-input>, <bash-stdout>, <task-notification>, ...).
 *
 * assistant records: synthetic messages (model "<synthetic>", isApiErrorMessage) are skipped.
 * Content blocks are split: 'text' blocks emit 'text', 'tool_use' blocks emit 'tool_use' with
 * text = `${name} ${compact JSON input}` capped by capRaw. thinking/redacted_thinking skipped.
 *
 * Automated sessions: unless includeAutomated, a file whose first user/assistant record carrying an
 * `entrypoint` has an `sdk-*` one (one-turn automated runs such as scheduled reviews, which can outnumber real sessions) yields
 * nothing at all.
 *
 * Every message gets the project of the file's first cwd (a session can cd elsewhere mid-way).
 *
 * Malformed or blank lines are skipped silently. Transcript text is data only.
 */

const MAX_TOOL_CHARS = 8000
const BOUNDARY = /[\s"'`()[\]{}<>,]/

/**
 * Raw text is still unredacted here, so a blind cut could leave a key fragment too short for any
 * redaction pattern. Back up to the last boundary instead; the real size caps happen in chunk.ts
 * after redaction.
 */
export function capRaw(text: string, max = MAX_TOOL_CHARS): string {
  if (text.length <= max) return text
  for (let i = max; i > 0; i--) if (BOUNDARY.test(text[i])) return text.slice(0, i).trimEnd()
  return ''
}
const WRAPPER_TAG =
  /^<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|bash-input|bash-stdout|bash-stderr|task-notification|user-prompt-submit-hook|system-reminder)>/
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g

type Block = { type?: string; text?: unknown; name?: unknown; id?: unknown; input?: unknown; tool_use_id?: unknown; content?: unknown }

interface RawRecord {
  type?: string
  customTitle?: unknown
  aiTitle?: unknown
  sessionId?: string
  timestamp?: string
  cwd?: string
  isMeta?: boolean
  isSidechain?: boolean
  isCompactSummary?: boolean
  isVisibleInTranscriptOnly?: boolean
  isApiErrorMessage?: boolean
  entrypoint?: string
  promptSource?: string
  origin?: { kind?: string }
  message?: { model?: string; content?: string | Block[] }
}

export function isAutomatedEntrypoint(entrypoint: string | undefined): boolean {
  return entrypoint?.startsWith('sdk') ?? false
}

function lines(filePath: string) {
  return createInterface({ input: createReadStream(filePath, { encoding: 'utf8' }), crlfDelay: Infinity })
}

function parse(raw: string): RawRecord | undefined {
  if (!raw.trim()) return undefined
  try {
    const rec = JSON.parse(raw)
    return rec && typeof rec === 'object' ? rec : undefined
  } catch {
    return undefined
  }
}

/** True when the first user/assistant record with an entrypoint is an `sdk-*` one. Reads only the file head. */
export async function isAutomatedSession(filePath: string): Promise<boolean> {
  const rl = lines(filePath)
  try {
    for await (const raw of rl) {
      if (!raw.includes('"entrypoint"')) continue
      const rec = parse(raw)
      if (rec && (rec.type === 'user' || rec.type === 'assistant') && rec.entrypoint) {
        return isAutomatedEntrypoint(rec.entrypoint)
      }
    }
    return false
  } finally {
    rl.close()
  }
}

/** Last custom-title and last ai-title seen in a transcript. Raw (UNREDACTED). */
export interface TitleCollector {
  custom?: string
  ai?: string
}

function collectTitle(rec: { type?: string; customTitle?: unknown; aiTitle?: unknown }, into: TitleCollector) {
  if (rec.type === 'custom-title' && typeof rec.customTitle === 'string' && rec.customTitle.trim()) {
    into.custom = rec.customTitle
  } else if (rec.type === 'ai-title' && typeof rec.aiTitle === 'string' && rec.aiTitle.trim()) {
    into.ai = rec.aiTitle
  }
}

/** Session label: the last custom-title, else the last ai-title, else undefined. */
export const pickTitle = (t: TitleCollector): string | undefined => t.custom ?? t.ai

/** Session label: the last custom-title, else the last ai-title, else undefined. Raw (UNREDACTED). */
export async function readSessionTitle(filePath: string): Promise<string | undefined> {
  const found: TitleCollector = {}
  for await (const raw of lines(filePath)) {
    if (!raw.includes('-title"')) continue
    const rec = parse(raw)
    if (rec) collectTitle(rec as { type?: string }, found)
  }
  return pickTitle(found)
}

export async function* readTranscript(
  filePath: string,
  opts: { includeAutomated?: boolean; titles?: TitleCollector } = {},
): AsyncGenerator<TranscriptMessage> {
  const includeAutomated = opts.includeAutomated ?? false
  const input = createReadStream(filePath, { encoding: 'utf8' })
  const rl = createInterface({ input, crlfDelay: Infinity })
  const toolNames = new Map<string, string>()
  let decided = includeAutomated
  let project: string | undefined
  let line = 0
  try {
    for await (const raw of rl) {
      line++
      const rec = parse(raw)
      if (opts.titles && rec) collectTitle(rec, opts.titles)
      if (!rec || (rec.type !== 'user' && rec.type !== 'assistant')) continue
      if (!decided && rec.entrypoint) {
        if (isAutomatedEntrypoint(rec.entrypoint)) {
          return
        }
        decided = true
      }
      if (!rec.sessionId || !rec.timestamp || Number.isNaN(Date.parse(rec.timestamp)) || !rec.message) continue
      const cwd = rec.cwd ?? ''
      if (project === undefined && cwd) project = projectFromCwd(cwd)
      const base = {
        sessionId: rec.sessionId,
        project: project ?? projectFromCwd(cwd),
        cwd,
        timestamp: rec.timestamp,
        sourcePath: filePath,
        line,
        entrypoint: rec.entrypoint,
        isSidechain: rec.isSidechain,
      }
      const content = rec.message.content

      if (rec.type === 'assistant') {
        if (rec.isApiErrorMessage || rec.message.model === '<synthetic>' || !Array.isArray(content)) continue
        for (const b of content) {
          if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
            yield { ...base, role: 'assistant', kind: 'text', text: b.text }
          } else if (b.type === 'tool_use' && typeof b.name === 'string') {
            if (typeof b.id === 'string') toolNames.set(b.id, b.name)
            const text = capRaw(`${b.name} ${JSON.stringify(b.input ?? {})}`)
            yield { ...base, role: 'assistant', kind: 'tool_use', toolName: b.name, text }
          }
        }
        continue
      }

      if (rec.isMeta || rec.isCompactSummary || rec.isVisibleInTranscriptOnly) continue

      if (Array.isArray(content) && content.some((b) => b.type === 'tool_result')) {
        for (const b of content) {
          if (b.type !== 'tool_result') continue
          const toolName = typeof b.tool_use_id === 'string' ? toolNames.get(b.tool_use_id) : undefined
          const text = capRaw(toolResultText(b.content))
          yield { ...base, role: 'user', kind: 'tool_result', toolName, text }
        }
        continue
      }

      if (!isHumanTyped(rec)) continue
      const text = promptText(content)
      if (!text || WRAPPER_TAG.test(text)) continue
      yield { ...base, role: 'user', kind: 'prompt', text }
    }
  } finally {
    rl.close()
    input.destroy()
  }
}

function isHumanTyped(rec: RawRecord): boolean {
  if (rec.isSidechain) return false
  if (rec.origin) return rec.origin.kind === 'human'
  if (rec.promptSource) return rec.promptSource === 'typed' || rec.promptSource === 'queued'
  return !isAutomatedEntrypoint(rec.entrypoint)
}

function promptText(content: string | Block[] | undefined): string {
  const raw =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content
            .filter((b) => b.type === 'text' && typeof b.text === 'string')
            .map((b) => b.text as string)
            .join('\n')
        : ''
  return raw.replace(SYSTEM_REMINDER, '').trim()
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((b: Block) => b?.type === 'text' && typeof b.text === 'string')
    .map((b: Block) => b.text as string)
    .join('\n')
}

/**
 * All transcript files under root: `<project-dir>/<session>.jsonl` plus, unless disabled,
 * subagent transcripts at `<project-dir>/<session>/subagents/agent-*.jsonl` (same sessionId as
 * the parent). Other nested .jsonl files (e.g. plugin logs) are ignored.
 */
export async function listTranscripts(
  root = path.join(os.homedir(), '.claude', 'projects'),
  opts: { includeSubagents?: boolean; onError?: (dir: string, error: unknown) => void } = {},
): Promise<string[]> {
  const includeSubagents = opts.includeSubagents ?? true
  const out: string[] = []
  const projects = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const p of projects) {
    if (!p.isDirectory()) continue
    const dir = path.join(root, p.name)
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      opts.onError?.(dir, error)
      continue
    }
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith('.jsonl')) out.push(path.join(dir, e.name))
      else if (includeSubagents && e.isDirectory()) {
        const sub = path.join(dir, e.name, 'subagents')
        const agents = await readdir(sub, { withFileTypes: true }).catch(() => [])
        for (const a of agents) {
          if (a.isFile() && a.name.startsWith('agent-') && a.name.endsWith('.jsonl')) out.push(path.join(sub, a.name))
        }
      }
    }
  }
  return out.sort()
}
