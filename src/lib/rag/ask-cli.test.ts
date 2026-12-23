import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./ask-flow', async (importOriginal) => ({ ...(await importOriginal<typeof import('./ask-flow')>()), runAsk: vi.fn() }))
vi.mock('@/lib/redact/private-terms-file', () => ({ requirePrivateTerms: vi.fn(), loadPrivateTerms: vi.fn() }))
vi.mock('@/lib/projects/files', () => ({ loadCatalog: vi.fn(async () => []), loadEdits: vi.fn(async () => ({})) }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/embed', () => ({ getEmbeddingProvider: vi.fn() }))
vi.mock('./card', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./card')>()),
  getAnthropicKey: vi.fn(),
  writeCard: vi.fn(),
}))
vi.mock('./store', () => ({ searchChunks: vi.fn() }))

import { askCli } from './ask-cli'
import { runAsk } from './ask-flow'
import { requirePrivateTerms, loadPrivateTerms } from '@/lib/redact/private-terms-file'
import { createServiceClient } from '@/lib/supabase/server'

describe('askCli', () => {
  let exit: ReturnType<typeof vi.spyOn>
  let err: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('process.exit must not be called')
    }) as never)
    err = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('returns 1 with the message and hint, no stack, and never exits when private terms are missing', async () => {
    vi.mocked(requirePrivateTerms).mockImplementation(() => {
      throw new Error('Private terms file not found: data/private-terms.txt')
    })

    const code = await askCli(['--card', 'launch'])

    expect(code).toBe(1)
    expect(exit).not.toHaveBeenCalled()
    expect(runAsk).not.toHaveBeenCalled()
    const lines = err.mock.calls.map((c: unknown[]) => String(c[0]))
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe('Private terms file not found: data/private-terms.txt')
    expect(lines[1]).toMatch(/Create it from .*private-terms\.example\.txt/)
    expect(lines.join('\n')).not.toMatch(/\n\s+at /)
    expect(err.mock.calls.every((c: unknown[]) => c.length === 1 && typeof c[0] === 'string')).toBe(true)
  })

  it('passes names and terms to runAsk and returns its code without creating a Supabase client', async () => {
    vi.mocked(requirePrivateTerms).mockReturnValue(1)
    vi.mocked(loadPrivateTerms).mockReturnValue(['Zorblax'])
    vi.mocked(runAsk).mockResolvedValue(7)

    const code = await askCli(['--card', 'launch', '--project', 'Lighthouse', '--vector'])

    expect(code).toBe(7)
    expect(exit).not.toHaveBeenCalled()
    expect(requirePrivateTerms).toHaveBeenCalledWith(undefined, { allowMissing: false })
    expect(runAsk).toHaveBeenCalledTimes(1)
    const args = vi.mocked(runAsk).mock.calls[0][0]
    expect(args).toMatchObject({ cardKind: 'launch', project: 'Lighthouse', plainVector: true })
    expect(args.names).toBeDefined()
    expect(args.terms).not.toBeNull()
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('passes null terms when the file is allowed to be missing and empty', async () => {
    vi.mocked(requirePrivateTerms).mockReturnValue(0)
    vi.mocked(runAsk).mockResolvedValue(0)

    const code = await askCli(['--allow-no-private-terms'])

    expect(code).toBe(0)
    expect(requirePrivateTerms).toHaveBeenCalledWith(undefined, { allowMissing: true })
    expect(vi.mocked(runAsk).mock.calls[0][0].terms).toBeNull()
    expect(loadPrivateTerms).not.toHaveBeenCalled()
    expect(createServiceClient).not.toHaveBeenCalled()
  })
})
