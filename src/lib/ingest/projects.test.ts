import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { canonicalProject, createProjectResolver, listDeveloperFolders, NO_PROJECT, projectFromCwd } from './projects'

describe('projectFromCwd', () => {
  it.each([
    ['/Users/x/Developer/QuillWork', 'QuillWork'],
    ['/Users/x/Developer/QuillWork/src/app', 'QuillWork'],
    ['/Users/x/Developer/lanternfish/.claude/worktrees/agent-abc', 'lanternfish'],
    ['/Users/x/Notebook/Maple Harbor', 'Maple Harbor'],
    ['/Users/x/Notebook/Maple Harbor/Session Notes', 'Session Notes'],
    ['/Users/x/Desktop/Nightjar', 'Nightjar'],
    ['/Users/x/Vaults/Reading/Resume', 'Resume'],
    ['/Users/x/Developer', NO_PROJECT],
    ['/Users/x/Developer/', NO_PROJECT],
    ['/Users/x/Vaults', NO_PROJECT],
    ['/Users/x', NO_PROJECT],
    ['/home/x', NO_PROJECT],
    ['/Users/x/.claude', NO_PROJECT],
    ['/Users/x/Desktop', NO_PROJECT],
    ['', NO_PROJECT],
  ])('%s -> %s', (cwd, expected) => {
    expect(projectFromCwd(cwd)).toBe(expected)
  })
})

describe('canonicalProject', () => {
  const dev = ['lanternfish', 'QuillWork', 'MapleHarbor', 'Tide-Pools']

  it.each([
    ['LanternFish', 'lanternfish'],
    ['lanternfish', 'lanternfish'],
    ['Quill Work', 'QuillWork'],
    ['quillwork', 'QuillWork'],
    ['Maple Harbor', 'MapleHarbor'],
    ['Tide Pools', 'Tide-Pools'],
    ['Resume', 'Resume'],
    [NO_PROJECT, NO_PROJECT],
  ])('%s -> %s', (name, expected) => {
    expect(canonicalProject(name, dev)).toBe(expected)
  })
})

describe('createProjectResolver', () => {
  it('folds non-Developer names to the first-seen casing', () => {
    const resolve = createProjectResolver(['lanternfish'])
    expect(resolve('Garden Plans')).toBe('Garden Plans')
    expect(resolve('garden plans')).toBe('Garden Plans')
    expect(resolve('LanternFish')).toBe('lanternfish')
    expect(resolve(NO_PROJECT)).toBe(NO_PROJECT)
  })
})

describe('listDeveloperFolders', () => {
  it('lists non-hidden, non-underscore directories only', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'cahoots-devfolders-'))
    for (const d of ['Alpha', 'beta', '.hidden', '_archive']) await mkdir(path.join(root, d))
    await writeFile(path.join(root, 'script.sh'), '')
    expect(await listDeveloperFolders(root)).toEqual(['Alpha', 'beta'])
  })

  it('returns [] for a missing root', async () => {
    expect(await listDeveloperFolders('/nonexistent/cahoots-test')).toEqual([])
  })
})
