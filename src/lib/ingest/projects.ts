import { readdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { NO_PROJECT } from '../types'

export { NO_PROJECT }

const HOME_CONTAINERS = new Set(['Developer', 'Vaults', 'Desktop', 'Documents', 'Downloads'])

/**
 * Project name for a working directory:
 * - anything under `Developer/<X>/...` (including .claude/worktrees) -> "X"
 * - container folders (home, ~/Developer, ~/Vaults, ~/Desktop,
 *   hidden folders like ~/.claude) -> NO_PROJECT
 * - otherwise the last path segment.
 */
export function projectFromCwd(cwd: string): string {
  const parts = cwd.split(/[\\/]+/).filter(Boolean)
  if (parts.length === 0) return NO_PROJECT
  const dev = parts.lastIndexOf('Developer')
  if (dev !== -1) return dev < parts.length - 1 ? parts[dev + 1] : NO_PROJECT
  const last = parts[parts.length - 1]
  if (last.startsWith('.')) return NO_PROJECT
  const homeDepth = parts[0] === 'Users' || parts[0] === 'home' ? 2 : parts[0] === 'root' ? 1 : -1
  if (parts.length === homeDepth) return NO_PROJECT
  if (parts.length === homeDepth + 1 && HOME_CONTAINERS.has(last)) return NO_PROJECT
  return last
}

const foldKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * Canonical project name: the ~/Developer folder whose name matches ignoring case, spaces and
 * punctuation (vault "Quill Work" -> "QuillWork", "LanternFish" -> "lanternfish"), else the name.
 */
export function canonicalProject(name: string, developerFolders: readonly string[]): string {
  if (name === NO_PROJECT) return name
  const key = foldKey(name)
  return developerFolders.find((f) => foldKey(f) === key) ?? name
}

/** Like canonicalProject, but names with no Developer folder fold to their first-seen casing. */
export function createProjectResolver(developerFolders: readonly string[]): (name: string) => string {
  const seen = new Map<string, string>()
  return (name) => {
    const canonical = canonicalProject(name, developerFolders)
    if (canonical === NO_PROJECT || canonical !== name) return canonical
    const key = foldKey(name)
    const first = seen.get(key)
    if (first) return first
    seen.set(key, name)
    return name
  }
}

export async function listDeveloperFolders(root = path.join(os.homedir(), 'Developer')): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('_'))
    .map((e) => e.name)
    .sort()
}
