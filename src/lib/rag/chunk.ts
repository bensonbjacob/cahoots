import os from 'node:os'
import { redact } from '@/lib/redact'
import type { GitCommit, TranscriptMessage, VaultNote } from '@/lib/types'

export interface Chunk {
  ordinal: number
  /** Redacted text. Safe to store and embed. */
  content: string
  occurredAt: string
  redactionCounts: Record<string, number>
}

export interface ChunkOptions {
  /** bge-small reads 512 tokens; 1,000 chars of code-heavy session text measured under that. */
  maxChars?: number
  /** Tool output is mostly file and command noise; off by default so chunks carry the story. */
  includeToolResults?: boolean
  toolResultCap?: number
  toolUseCap?: number
  /** Session title (raw); scrubbed, redacted, capped and prepended to every window as context. */
  title?: string
}

const MAX_CHARS = 1000
const HEADER_CHARS = 150
const MIN_TAIL = 200
const TITLE_CHARS = 80

// Tool output that is file or web content, not the story of the session.
const DROP_RESULTS = new Set(['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'NotebookRead', 'LS'])

const TRAILER = /^(Signed-off-by|Co-Authored-By|Reviewed-by|Acked-by|Reported-by|Tested-by|Helped-by|Suggested-by):.*(\n|$)/gim
const PLACEHOLDER = /\[REDACTED:[a-z_]+\]/g

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const HOME = os.homedir()
const HOME_USER = HOME.split('/').filter(Boolean).at(-1)
const HOME_RES = [
  ...(HOME.length > 1 ? [new RegExp(escapeRe(HOME) + `(?![^/\\s"'\\\\])`, 'g')] : []),
  /(\/Users|\/home)\/[^/\s"'\\]+/g,
  // Claude Code project folders encode the path with dashes: -Users-name-Developer-X.
  ...(HOME_USER ? [new RegExp(`-(Users|home)-${escapeRe(HOME_USER)}\\b`, 'g')] : []),
  /-Users-[A-Za-z0-9_.]+(?=-)/g,
]

/** Home folders carry the username; collapse them to ~ before anything is redacted or stored. */
export function scrubHome(text: string): string {
  return HOME_RES.reduce((t, re) => t.replace(re, '~'), text)
}

function addCounts(into: Record<string, number>, from: Record<string, number>) {
  for (const [k, v] of Object.entries(from)) into[k] = (into[k] ?? 0) + v
}

/**
 * Where to cut `text` so the head is at most `limit` chars: the last newline, else the last space,
 * in the back half of the window; a hard cut otherwise. Never inside a redaction placeholder.
 */
function cutIndex(text: string, limit: number): number {
  if (text.length <= limit) return text.length
  const nl = text.lastIndexOf('\n', limit)
  const sp = text.lastIndexOf(' ', limit)
  let cut = nl >= limit / 2 ? nl : sp >= limit / 2 ? sp : limit
  for (const m of text.slice(0, limit + 40).matchAll(PLACEHOLDER)) {
    const end = m.index + m[0].length
    if (m.index < cut && cut < end) cut = m.index > 0 ? m.index : end
  }
  return cut
}

/** Cut, then redact again: a cut can turn the prefix of a harmless long token into a match. */
function capRedacted(text: string, limit: number): { text: string; counts: Record<string, number> } {
  let lim = limit
  for (;;) {
    const r = redact(text.slice(0, cutIndex(text, lim)).trimEnd())
    if (r.text.length <= limit) return r
    lim -= r.text.length - limit
  }
}

interface Window {
  start: number
  content: string
  counts: Record<string, number>
}

/**
 * Split already-redacted text into windows of at most maxChars. Continuation windows start with
 * `header`. Each window is redacted again after cutting, and a tail under MIN_TAIL is avoided by
 * cutting the previous window earlier.
 */
function windows(text: string, maxChars: number, header = '', prefix = ''): Window[] {
  const out: Window[] = []
  let pos = 0
  while (pos < text.length) {
    const head = (prefix ? prefix + '\n' : '') + (out.length > 0 && header ? header + '\n' : '')
    const room = maxChars - head.length
    const remaining = text.length - pos
    // cutIndex looks at most a placeholder's length past the limit.
    const rest = text.slice(pos, pos + room + 40)
    let limit = room
    if (remaining > room && remaining - room < MIN_TAIL) limit = Math.max(Math.ceil(room / 2), remaining - MIN_TAIL - 1)
    let cut = cutIndex(rest, limit)
    let r = redact(head + rest.slice(0, cut).trimEnd())
    while (r.text.length > maxChars) {
      limit -= r.text.length - maxChars
      cut = cutIndex(rest, limit)
      r = redact(head + rest.slice(0, cut).trimEnd())
    }
    if (r.text.trim().length > head.trim().length) out.push({ start: pos, content: r.text, counts: r.counts })
    pos += cut
    while (pos < text.length && /\s/.test(text[pos])) pos++
  }
  return out
}

function line(m: TranscriptMessage, o: Required<ChunkOptions>): { text: string; counts: Record<string, number> } | null {
  if (m.kind === 'tool_result' && (!o.includeToolResults || (m.toolName && DROP_RESULTS.has(m.toolName)))) return null
  // Redact first, then cap: truncating raw text could cut a secret below its pattern's minimum length.
  const { text, counts } = redact(scrubHome(m.text.trim()))
  if (!text) return null
  const capped = (cap: number) => {
    const r = capRedacted(text, cap)
    addCounts(counts, r.counts)
    return r.text
  }
  switch (m.kind) {
    case 'prompt':
      return { text: `USER: ${text}`, counts }
    case 'text':
      return { text: `CLAUDE: ${text}`, counts }
    case 'tool_use':
      return { text: `TOOL ${capped(o.toolUseCap)}`, counts }
    case 'tool_result':
      return { text: `RESULT${m.toolName ? ` (${m.toolName})` : ''}: ${capped(o.toolResultCap)}`, counts }
  }
}

/**
 * One session's messages (in order) to chunks. A chunk opens at each human prompt and holds
 * what followed it, split into windows of at most maxChars; continuation windows repeat the
 * start of the prompt so they keep their context.
 */
export function chunkSession(messages: TranscriptMessage[], opts: ChunkOptions = {}): Chunk[] {
  const o: Required<ChunkOptions> = {
    maxChars: MAX_CHARS,
    includeToolResults: false,
    toolResultCap: 800,
    toolUseCap: 120,
    title: '',
    ...opts,
  }
  // Titles say what the whole session was for; mid-session windows otherwise lack that context.
  const titleText = o.title ? capRedacted(redact(scrubHome(o.title.replace(/\s+/g, ' ').trim())).text, TITLE_CHARS).text : ''
  const prefix = titleText ? `SESSION: ${titleText}` : ''
  const chunks: Chunk[] = []
  let lines: { text: string; at: string; counts: Record<string, number> }[] = []
  let header = ''

  const flush = () => {
    if (lines.length === 0) return
    const starts: number[] = []
    let off = 0
    for (const l of lines) {
      starts.push(off)
      off += l.text.length + 1
    }
    const ws = windows(lines.map((l) => l.text).join('\n'), o.maxChars, header, prefix)
    ws.forEach((w, wi) => {
      const next = ws[wi + 1]?.start ?? Infinity
      const counts = { ...w.counts }
      let at = lines[0].at
      lines.forEach((l, li) => {
        if (starts[li] <= w.start) at = l.at
        if (starts[li] >= w.start && starts[li] < next) addCounts(counts, l.counts)
      })
      chunks.push({ ordinal: chunks.length, content: w.content, occurredAt: at, redactionCounts: counts })
    })
    lines = []
  }

  for (const m of messages) {
    const l = line(m, o)
    if (m.kind === 'prompt') {
      flush()
      header = ''
      if (l) {
        const cap = Math.min(HEADER_CHARS, Math.floor(o.maxChars / 4))
        const snippet = capRedacted(l.text.replace(/\s+/g, ' '), cap).text
        header = snippet.length < l.text.length ? `${snippet} …` : snippet
      }
    }
    if (l) lines.push({ text: l.text, at: m.timestamp, counts: l.counts })
  }
  flush()
  return chunks
}

export function chunkCommit(c: GitCommit, maxChars = MAX_CHARS): Chunk {
  const raw = [
    `COMMIT ${c.repo} ${c.hash.slice(0, 8)} ${c.authorDate}`,
    c.subject,
    c.body.replace(TRAILER, '').trim(),
    `(${c.filesChanged} files, +${c.insertions} -${c.deletions})`,
  ]
    .filter(Boolean)
    .join('\n')
  const { text, counts } = redact(scrubHome(raw))
  const final = capRedacted(text, maxChars)
  addCounts(counts, final.counts)
  return { ordinal: 0, content: final.text, occurredAt: c.authorDate, redactionCounts: counts }
}

/** A vault session note, split at headings into windows of at most maxChars, each prefixed with the title. */
export function chunkNote(note: VaultNote, maxChars = MAX_CHARS): Chunk[] {
  const { text, counts } = redact(scrubHome(note.text))
  const title = capRedacted(redact(scrubHome(note.title)).text, 120).text
  const head = `NOTE ${title} (${note.date})\n`
  const room = maxChars - head.length
  const sections = text.split(/\n(?=#{1,3} )/).map((s) => s.trim()).filter(Boolean)
  // Note-level counts go on the first chunk so totals aren't multiplied.
  const pieces: { text: string; counts: Record<string, number> }[] = []
  let cur = { text: '', counts: { ...counts } }
  for (const sec of sections) {
    for (const w of windows(sec, room)) {
      if (cur.text && cur.text.length + 2 + w.content.length > room) {
        pieces.push(cur)
        cur = { text: '', counts: {} }
      }
      cur.text = cur.text ? `${cur.text}\n\n${w.content}` : w.content
      addCounts(cur.counts, w.counts)
    }
  }
  if (cur.text) pieces.push(cur)
  return pieces.map((p, i) => {
    const final = capRedacted(head + p.text, maxChars)
    addCounts(p.counts, final.counts)
    return { ordinal: i, content: final.text, occurredAt: note.date, redactionCounts: p.counts }
  })
}
