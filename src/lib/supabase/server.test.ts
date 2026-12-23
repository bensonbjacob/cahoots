import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from './server'

describe('createServiceClient', () => {
  let dir: string
  const saved = { u: process.env.NEXT_PUBLIC_SUPABASE_URL, k: process.env.SUPABASE_SERVICE_ROLE_KEY }
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cahoots-srv-'))
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    vi.spyOn(process, 'cwd').mockReturnValue(dir)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    if (saved.u !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = saved.u
    if (saved.k !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = saved.k
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('throws when neither env nor data/db.json has the address', () => {
    expect(() => createServiceClient()).toThrow(/must be set/)
  })

  it('falls back to data/db.json', () => {
    fs.mkdirSync(path.join(dir, 'data'))
    fs.writeFileSync(path.join(dir, 'data', 'db.json'), JSON.stringify({ url: 'http://127.0.0.1:54321', serviceKey: 'k' }))
    expect(createServiceClient()).toBeDefined()
  })

  it('uses the env vars when set', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
    expect(createServiceClient()).toBeDefined()
  })
})
