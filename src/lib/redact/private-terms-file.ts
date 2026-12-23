// Node-only loader, kept apart from the pure redactor so client bundles never pull in fs.
import fs from 'node:fs'
import nodePath from 'node:path'
import { hasPrivateTerms, setPrivateTerms } from './index'
import { parsePrivateTerms } from './private-terms'

/**
 * `<repo>/data/private-terms.txt`, resolved from the working directory when called. Scripts and
 * `next` both run from the repo root. (Resolving from import.meta.url at module load broke the
 * Next server build, which is why the montage loader once carried its own copy of this logic.)
 */
export function defaultPrivateTermsPath(): string {
  return nodePath.join(process.cwd(), 'data', 'private-terms.txt')
}

/** Read and parse a terms file. Throws if it can't be read. */
export function loadPrivateTerms(file: string = defaultPrivateTermsPath()): string[] {
  return parsePrivateTerms(fs.readFileSync(/*turbopackIgnore: true*/ file, 'utf8'))
}

/**
 * Call once at startup, before any redact(). Loads the terms file and makes it
 * the default for redact() and assertClean(); returns how many terms loaded.
 *
 * Fails closed: throws (naming the path, never its contents) if the file is
 * missing, not a file, unreadable, empty or holds an unusable term. On any
 * failure earlier terms stay in place. `allowMissing` tolerates only a missing
 * file (returns 0); use it for tests and demos, never for ingest.
 */
export function requirePrivateTerms(
  path: string = defaultPrivateTermsPath(),
  { allowMissing = false }: { allowMissing?: boolean } = {},
): number {
  let stat: fs.Stats
  try {
    stat = fs.statSync(/*turbopackIgnore: true*/ path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      loadedCount = 0
      if (allowMissing) return 0
      throw new Error(`private terms file not found: ${path}`)
    }
    throw new Error(`cannot read private terms file: ${path}`)
  }
  if (!stat.isFile()) throw new Error(`private terms file is not a file: ${path}`)
  if (stat.mode & 0o077) {
    const name = nodePath.basename(path)
    try {
      fs.chmodSync(/*turbopackIgnore: true*/ path, 0o600)
      process.stderr.write(`private terms: ${name} was readable by others; changed to owner-only (0600)\n`)
    } catch {
      process.stderr.write(`private terms: ${name} is readable by others and could not be changed; run chmod 600\n`)
    }
  }
  let text: string
  try {
    text = fs.readFileSync(/*turbopackIgnore: true*/ path, 'utf8')
  } catch {
    throw new Error(`cannot read private terms file: ${path}`)
  }
  const terms = parsePrivateTerms(text)
  try {
    setPrivateTerms(terms)
  } catch (e) {
    throw new Error(`${(e as Error).message} in ${path}`)
  }
  loadedCount = terms.length
  return terms.length
}

let loadedCount = 0

/** True while the last `requirePrivateTerms` loaded at least one term and terms are still set; lets callers fail closed. */
export function privateTermsLoaded(): boolean {
  return loadedCount > 0 && hasPrivateTerms()
}
