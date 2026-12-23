// Pre-publish leak scan helpers. Pure: the CLI (scripts/publish-scan.mts) does the git and fs work.
// The scan reports where private strings occur (commit, file, count), never the strings themselves.

/**
 * Every form a private string can take in a repo: as written, with separators squashed out, and
 * with its words (split at separators and at CamelCase) joined by each common separator, so a
 * folder "MapleHarbor" also catches "maple harbor", "MAPLE_HARBOR" and "maple-harbor".
 */
export function needleForms(term: string): string[] {
  const raw = term.normalize('NFC').trim()
  const t = raw.toLowerCase()
  if (t.length < 3) return []
  const out = new Set([t])
  const squashed = t.replace(/[\s._-]+/g, '')
  if (squashed.length >= 3) out.add(squashed)
  const words = raw
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .toLowerCase()
    .split(/[\s._-]+/)
    .filter(Boolean)
  if (words.length >= 2) for (const sep of [' ', '_', '-', '.']) out.add(words.join(sep))
  if (words.length === 2) out.add(words[1] + words[0])
  return [...out]
}

/**
 * Needles from the private-terms list plus the user's project folder names. Folder names shorter
 * than 4 characters are dropped: they match too much ordinary text to be useful in a count.
 * `allowFolders` names folders that are ordinary words and not private (e.g. "Dashboard");
 * it never removes a private term.
 */
export function buildNeedles(
  terms: readonly string[],
  folders: readonly string[],
  allowFolders: readonly string[] = [],
): string[] {
  const allow = new Set(allowFolders.map((a) => a.trim().toLowerCase()))
  const all = new Set<string>()
  for (const t of terms) for (const n of needleForms(t)) all.add(n)
  for (const f of folders) {
    if (f.startsWith('.') || f.length < 4 || allow.has(f.toLowerCase())) continue
    for (const n of needleForms(f)) all.add(n)
  }
  return [...all].sort()
}

/** Case-insensitive count of needle hits in one text, as a total only. */
export function countHits(text: string, needles: readonly string[]): number {
  const hay = text.normalize('NFC').toLowerCase()
  let n = 0
  for (const needle of needles) {
    let i = hay.indexOf(needle)
    while (i !== -1) {
      n++
      i = hay.indexOf(needle, i + needle.length)
    }
  }
  return n
}

/** Home paths of the real account (`/Users/<account>`); invented fixture homes don't count. */
export function countHomePaths(text: string, account: string): number {
  const want = account.toLowerCase()
  let n = 0
  for (const m of text.matchAll(/\/(?:Users|home)\/([A-Za-z0-9._-]+)/g)) {
    if (m[1].toLowerCase() === want) n++
  }
  return n
}

/**
 * Blanks out strings the user chose to publish even though they contain a private term, such as
 * their own GitHub handle in the commit author and repo URL, so only the rest of the text is
 * counted. `blocked` is the private terms (and folder names) as written: a string equal to one of
 * them is refused, so this can never allow a private term itself, only a longer string or a
 * squashed form that happens to contain one. Returns the text lowercased (counting ignores case).
 */
export function maskAllowed(text: string, allow: readonly string[], blocked: readonly string[]): string {
  let hay = text.normalize('NFC').toLowerCase()
  const asWritten = new Set(blocked.map((b) => b.normalize('NFC').trim().toLowerCase()))
  for (const raw of allow) {
    const a = raw.normalize('NFC').trim().toLowerCase()
    if (a.length < 4) throw new Error(`--allow-term "${raw}" is too short`)
    if (asWritten.has(a)) throw new Error(`--allow-term "${raw}" is a private term itself`)
    hay = hay.split(a).join(' '.repeat(a.length))
  }
  return hay
}
