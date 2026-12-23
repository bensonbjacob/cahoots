import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findPort, parseCli, prepareHome, startPage } from './cli'

describe('parseCli', () => {
  it('opens the app by default, or with sample data', () => {
    expect(parseCli([])).toEqual({ kind: 'serve', sample: false })
    expect(parseCli(['sample'])).toEqual({ kind: 'serve', sample: true })
  })
  it('passes flags on to the scripts, and stats always saves', () => {
    expect(parseCli(['stats', '--since', '2026-01-01'])).toEqual({ kind: 'script', file: 'stats.ts', args: ['--write', '--since', '2026-01-01'] })
    expect(parseCli(['cards', '--model', 'haiku'])).toEqual({ kind: 'script', file: 'cards.mts', args: ['--model', 'haiku'] })
  })
  it('refuses commands it does not have', () => {
    for (const bad of [['db'], ['ingest', '--all'], ['sample', 'x'], ['nope']]) expect(parseCli(bad).kind).toBe('error')
  })
})

describe('home folder', () => {
  let tmp: string
  let home: string
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cahoots-cli-'))
    home = path.join(tmp, 'home')
  })
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

  it('is private to its owner', () => {
    prepareHome(home)
    expect(fs.statSync(home).mode & 0o777).toBe(0o700)
    expect(fs.statSync(path.join(home, 'data')).mode & 0o777).toBe(0o700)
  })
  it('opens setup until stats exist', () => {
    prepareHome(home)
    expect(startPage(home, false)).toBe('/setup')
    expect(startPage(home, true)).toBe('/montage?sample=1')
    fs.writeFileSync(path.join(home, 'data', 'stats.json'), '{}')
    expect(startPage(home, false)).toBe('/montage')
  })
})

describe('findPort', () => {
  it('skips ports in use and gives up after ten', async () => {
    expect(await findPort(100, async (p) => p === 102)).toBe(102)
    await expect(findPort(100, async () => false)).rejects.toThrow('100 to 109')
  })
})
