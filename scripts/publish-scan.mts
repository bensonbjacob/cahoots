// Pre-publish leak scan: counts private strings in every commit (files, messages, author names)
// of a git repo, using data/private-terms.txt, the folder names in ~/Developer and in your notes
// folders, and the account's home path. Prints commit, file and count only, never the matched text.
//
// Usage: pnpm tsx scripts/publish-scan.mts [--repo PATH | --dir PATH] [--developer ~/Developer] [--notes DIR ...] [--allow-folder NAME ...] [--allow-term TEXT ...]
// --allow-term blanks out one exact string you chose to publish (e.g. your GitHub handle) before
// counting; it refuses a string that is itself a private term.
// --dir scans a plain folder (every file and path under it, skipping .git and node_modules) for a
// copy that is not a git repo yet.
// Exit code 0 means zero hits everywhere; 1 means something was found; 2 means a folder is missing.
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { resolveNotesRoots } from '@/lib/projects/detect'
import { loadEdits } from '@/lib/projects/files'
import { loadPrivateTerms } from '@/lib/redact/private-terms-file'
import { checkScanRoots, scanDir, scannableText, subfolderNames } from '@/lib/publish/files'
import { buildNeedles, countHits, countHomePaths, maskAllowed } from '@/lib/publish/scan'

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const repo = path.resolve(arg('--repo', process.cwd()))
const devRoot = arg('--developer', path.join(os.homedir(), 'Developer'))
const account = os.userInfo().username

const terms = loadPrivateTerms() // throws if the file is missing: never scan with no terms
// --notes DIR (repeatable): notes folders whose subfolder names are private too (project and life
// areas). Always adds the notesRoots in data/projects.json.
const notesArgs = process.argv.flatMap((a, i, all) => (a === '--notes' && all[i + 1] ? [all[i + 1]] : []))
const notesRoots = [...new Set([...notesArgs.map((r) => resolveNotesRoots([r])[0]), ...resolveNotesRoots((await loadEdits()).notesRoots)])]
const rootsError = checkScanRoots(devRoot, notesRoots)
if (rootsError) {
  console.error(rootsError)
  process.exit(2)
}
console.log(`notes folders: ${notesRoots.join(', ')}`)
const folders = subfolderNames([devRoot, ...notesRoots])
// --allow-folder NAME (repeatable): a folder name that is an ordinary word, not private.
const allowFolders = process.argv.flatMap((a, i, all) => (a === '--allow-folder' && all[i + 1] ? [all[i + 1]] : []))
const needles = buildNeedles(terms, folders, allowFolders)
const allowTerms = process.argv.flatMap((a, i, all) => (a === '--allow-term' && all[i + 1] ? [all[i + 1]] : []))
const blocked = [...terms, ...folders]
maskAllowed('', allowTerms, blocked) // fail fast on a private or too-short --allow-term
const hitsIn = (text: string) => countHits(maskAllowed(text, allowTerms, blocked), needles) + countHomePaths(text, account)
console.log(
  `needles: ${terms.length} terms, ${folders.length} project folders (${allowFolders.length} allowed) -> ${needles.length} forms; ${allowTerms.length} allowed strings`,
)

const dirIdx = process.argv.indexOf('--dir')
if (dirIdx > -1) {
  const dir = path.resolve(process.argv[dirIdx + 1] ?? '.')
  const { files, hits, report } = scanDir(dir, hitsIn)
  for (const line of report) console.log(line)
  console.log(`${files} files scanned, ${hits} hits`)
  process.exit(hits === 0 ? 0 : 1)
}

const git = (...args: string[]) =>
  execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 30 })

const gitBytes = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { maxBuffer: 1 << 30 })

const commits = git('rev-list', '--all').split('\n').filter(Boolean)
let total = 0
const seenBlobs = new Map<string, number>()
const seenPaths = new Set<string>()

for (const c of commits) {
  const short = c.slice(0, 7)
  const meta = git('show', '-s', '--format=%an <%ae>%n%cn <%ce>%n%B', c)
  const metaHits = hitsIn(meta)
  if (metaHits) {
    console.log(`${short} message/author: ${metaHits}`)
    total += metaHits
  }
  for (const line of git('ls-tree', '-r', c).split('\n').filter(Boolean)) {
    const [info, file] = line.split('\t')
    const [, type, blob] = info.split(' ')
    if (type !== 'blob') continue
    if (!seenBlobs.has(blob)) {
      seenBlobs.set(blob, hitsIn(scannableText(gitBytes('cat-file', 'blob', blob))))
      const n = seenBlobs.get(blob)!
      if (n) {
        console.log(`${short} ${file}: ${n}`)
        total += n
      }
    }
    if (seenPaths.has(file)) continue
    seenPaths.add(file)
    const pathHits = hitsIn(file)
    if (pathHits) {
      console.log(`${short} path ${file}: ${pathHits}`)
      total += pathHits
    }
  }
}

console.log(`${commits.length} commits, ${seenBlobs.size} distinct files scanned, ${total} hits`)
process.exit(total === 0 ? 0 : 1)
