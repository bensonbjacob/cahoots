import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { VaultNote } from '../types'

/*
 * Vault session notes live at `<root>/<Project>/Session Notes/*.md`. Only top-level .md files are
 * read: README.md, subfolders (archive/) and `_`-prefixed projects (_Template) are skipped.
 *
 * Real notes rarely carry a frontmatter date or a dated filename; most put it in the header as
 * `**Date:** YYYY-MM-DD` or `- **Start:** YYYY-MM-DD ...`, so the first ISO date in the first lines
 * of the body is used before falling back to mtime. Note text is data only.
 */

const NOTES_DIR = 'Session Notes'
const HEADER_LINES = 15
const ISO_DATE = /\b(20\d{2}-\d{2}-\d{2})\b/g

/** First `20YY-MM-DD` in the text that is a real calendar day (2026-13-45 and 2026-02-30 are not). */
function firstValidDate(text: string | undefined): string | undefined {
  for (const m of (text ?? '').matchAll(ISO_DATE)) {
    const [y, mo, d] = m[1].split('-').map(Number)
    const t = new Date(Date.UTC(y, mo - 1, d))
    if (t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d) return m[1]
  }
  return undefined
}

export async function listVaultNotes(root: string): Promise<string[]> {
  const out: string[] = []
  const projects = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const p of projects) {
    if (!p.isDirectory() || p.name.startsWith('_') || p.name.startsWith('.')) continue
    const dir = path.join(root, p.name, NOTES_DIR)
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith('.md') && e.name.toLowerCase() !== 'readme.md') {
        out.push(path.join(dir, e.name))
      }
    }
  }
  return out.sort()
}

export async function readVaultNote(filePath: string): Promise<VaultNote> {
  const raw = (await readFile(filePath, 'utf8')).replace(/\r\n/g, '\n')
  const { meta, body } = splitFrontmatter(raw)
  const stem = path.basename(filePath, '.md')
  const date =
    firstValidDate(meta.date) ??
    firstValidDate(stem) ??
    firstValidDate(body.split('\n').slice(0, HEADER_LINES).join('\n')) ??
    localDate((await stat(filePath)).mtime)
  const heading = body.match(/^#\s+(.+?)\s*#*\s*$/m)?.[1]
  return {
    project: path.basename(path.dirname(path.dirname(filePath))),
    path: filePath,
    date,
    title: unquote(meta.title) || heading || stem,
    text: body.trim(),
  }
}

/** A note that cannot be read is skipped and handed to onError; it never aborts the rest. */
export async function readVaultNotes(
  root: string,
  opts: { onError?: (file: string, error: unknown) => void } = {},
): Promise<VaultNote[]> {
  const files = await listVaultNotes(root)
  const results = await Promise.allSettled(files.map(readVaultNote))
  const notes: VaultNote[] = []
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') notes.push(r.value)
    else opts.onError?.(files[i], r.reason)
  })
  return notes
}

function splitFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const m = raw.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/)
  if (!m) return { meta: {}, body: raw }
  const meta: Record<string, string> = {}
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
    if (kv) meta[kv[1].toLowerCase()] = kv[2].trim()
  }
  return { meta, body: raw.slice(m[0].length) }
}

function unquote(v: string | undefined): string {
  return (v ?? '').replace(/^(["'])(.*)\1$/, '$2').trim()
}

function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
