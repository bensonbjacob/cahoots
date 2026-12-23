// File-system half of the pre-publish leak scan (scripts/publish-scan.mts): which folder names
// count as private, and the walk over a plain folder. Reports paths and counts, never the matches.
import fs from 'node:fs'
import path from 'node:path'

/**
 * Folders whose subfolder names are private. Fails closed: with no notes folders, or any folder
 * missing, the scan would quietly check fewer names, so it returns an error instead.
 */
export function checkScanRoots(devRoot: string, notesRoots: readonly string[]): string | null {
  if (notesRoots.length === 0) return 'No notes folders: pass --notes DIR or set notesRoots in data/projects.json.'
  const isDir = (r: string) => fs.statSync(r, { throwIfNoEntry: false })?.isDirectory() ?? false
  const missing = notesRoots.filter((r) => !isDir(r))
  if (missing.length > 0) return `Notes folder not found: ${missing.join(', ')}`
  if (!isDir(devRoot)) return `Projects folder not found: ${devRoot} (pass --developer DIR)`
  return null
}

/**
 * Distinct names of the folders directly inside each root; files are ignored. A link to a folder
 * counts, and so does a dangling link: its name may still be private.
 */
export function subfolderNames(roots: readonly string[]): string[] {
  const isFolder = (root: string, d: fs.Dirent) =>
    d.isDirectory() ||
    (d.isSymbolicLink() && (fs.statSync(path.join(root, d.name), { throwIfNoEntry: false })?.isDirectory() ?? true))
  const names = roots.flatMap((root) =>
    fs.readdirSync(root, { withFileTypes: true }).filter((d) => isFolder(root, d)).map((d) => d.name),
  )
  return [...new Set(names)]
}

/**
 * The text to count in a file's raw bytes. Bytes with a NUL are binary or UTF-16, so they are read
 * as UTF-8 (each NUL ending a string) and as UTF-16 in both byte orders at both alignments; one
 * string can count twice, which is fine for a gate that wants zero. Text inside compressed data, such as a PNG's pixels, can't be seen: look at images by eye.
 */
export function scannableText(bytes: Buffer): string {
  const utf8 = bytes.toString('utf8')
  if (!bytes.includes(0)) return utf8
  const views = [utf8.replaceAll('\u0000', '\n')]
  for (const offset of [0, 1]) {
    const even = Buffer.from(bytes.subarray(offset, bytes.length - ((bytes.length - offset) % 2)))
    views.push(even.toString('utf16le'), even.swap16().toString('utf16le'))
  }
  return views.join('\n')
}

export type DirScan = { files: number; hits: number; report: string[] }

/**
 * Counts hits in every path, file body and link target under `dir`, skipping .git and
 * node_modules. Links are read, never followed.
 */
export function scanDir(dir: string, hitsIn: (text: string) => number): DirScan {
  const out: DirScan = { files: 0, hits: 0, report: [] }
  const add = (label: string, n: number) => {
    if (n === 0) return
    out.report.push(`${label}: ${n}`)
    out.hits += n
  }
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue
      const full = path.join(d, e.name)
      const rel = path.relative(dir, full)
      add(`path ${rel}`, hitsIn(rel))
      if (e.isDirectory()) {
        walk(full)
        continue
      }
      if (e.isSymbolicLink()) {
        out.files++
        add(rel, hitsIn(fs.readlinkSync(full)))
        continue
      }
      if (!e.isFile()) continue
      out.files++
      add(rel, hitsIn(scannableText(fs.readFileSync(full))))
    }
  }
  walk(dir)
  return out
}
