import { describe, expect, it, vi } from 'vitest'
import { createVoyageProvider } from './voyage'
import { getEmbeddingProvider } from './index'

function fakeFetch(dims = 4) {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { input: string[] }
    // Return out of order to check index sorting.
    const data = body.input.map((_, i) => ({ embedding: Array(dims).fill(i), index: i })).reverse()
    return new Response(JSON.stringify({ data }), { status: 200 })
  })
}

describe('voyage provider', () => {
  it('sends document/query input types and returns vectors in input order', async () => {
    const f = fakeFetch()
    const p = createVoyageProvider({ apiKey: 'test-key', fetchImpl: f as unknown as typeof fetch })
    const vecs = await p.embedDocuments(['a', 'b', 'c'])
    expect(vecs.map((v) => v[0])).toEqual([0, 1, 2])
    const sent = JSON.parse(String(f.mock.calls[0][1]?.body))
    expect(sent).toMatchObject({ model: 'voyage-4', input_type: 'document', output_dimension: 1024 })
    await p.embedQuery('q')
    expect(JSON.parse(String(f.mock.calls[1][1]?.body)).input_type).toBe('query')
    expect(p.id).toBe('voyage:voyage-4:1024')
  })

  it('batches large inputs', async () => {
    const f = fakeFetch()
    const p = createVoyageProvider({ apiKey: 'k', fetchImpl: f as unknown as typeof fetch })
    const vecs = await p.embedDocuments(Array.from({ length: 300 }, (_, i) => `t${i}`))
    expect(vecs).toHaveLength(300)
    expect(f).toHaveBeenCalledTimes(3)
  })

  it('refuses unredacted text before any request', async () => {
    const f = fakeFetch()
    const p = createVoyageProvider({ apiKey: 'k', fetchImpl: f as unknown as typeof fetch })
    await expect(p.embedDocuments(['mail me at dev@example.com'])).rejects.toThrow()
    expect(f).not.toHaveBeenCalled()
  })

  it('reports HTTP status without the response body', async () => {
    const f = vi.fn(async () => new Response('echo of secret input', { status: 400 }))
    const p = createVoyageProvider({ apiKey: 'k', fetchImpl: f as unknown as typeof fetch })
    await expect(p.embedQuery('hello')).rejects.toThrow(/HTTP 400$/)
  })

  describe('retry and timeout', () => {
    const ok = () => new Response(JSON.stringify({ data: [{ embedding: [1], index: 0 }] }), { status: 200 })
    function make(f: unknown, extra: Record<string, unknown> = {}) {
      const sleep = vi.fn(async (_ms: number) => {})
      const p = createVoyageProvider({ apiKey: 'k', fetchImpl: f as typeof fetch, sleep, ...extra })
      return { p, sleep }
    }

    it('retries 429 and 5xx then succeeds', async () => {
      const f = vi
        .fn()
        .mockResolvedValueOnce(new Response('x', { status: 429 }))
        .mockResolvedValueOnce(new Response('x', { status: 503 }))
        .mockResolvedValueOnce(ok())
      const { p, sleep } = make(f)
      await expect(p.embedQuery('hi')).resolves.toEqual([1])
      expect(f).toHaveBeenCalledTimes(3)
      expect(sleep).toHaveBeenCalledTimes(2)
    })

    it('retries network errors', async () => {
      const f = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(ok())
      const { p } = make(f)
      await expect(p.embedQuery('hi')).resolves.toEqual([1])
      expect(f).toHaveBeenCalledTimes(2)
    })

    it('gives up after 4 attempts with status only', async () => {
      const f = vi.fn(async () => new Response('echo secret input', { status: 500 }))
      const { p } = make(f)
      await expect(p.embedQuery('hi')).rejects.toThrow(/HTTP 500$/)
      expect(f).toHaveBeenCalledTimes(4)
    })

    it('does not retry other 4xx', async () => {
      const f = vi.fn(async () => new Response('x', { status: 401 }))
      const { p, sleep } = make(f)
      await expect(p.embedQuery('hi')).rejects.toThrow(/HTTP 401$/)
      expect(f).toHaveBeenCalledTimes(1)
      expect(sleep).not.toHaveBeenCalled()
    })

    it('honors Retry-After, capped at 60s', async () => {
      const f = vi
        .fn()
        .mockResolvedValueOnce(new Response('x', { status: 429, headers: { 'retry-after': '7' } }))
        .mockResolvedValueOnce(new Response('x', { status: 429, headers: { 'retry-after': '999' } }))
        .mockResolvedValueOnce(ok())
      const { p, sleep } = make(f)
      await p.embedQuery('hi')
      expect(sleep.mock.calls.map((c) => c[0])).toEqual([7000, 60000])
    })

    it('backs off exponentially with jitter when no Retry-After', async () => {
      const f = vi
        .fn()
        .mockResolvedValueOnce(new Response('x', { status: 500 }))
        .mockResolvedValueOnce(new Response('x', { status: 500 }))
        .mockResolvedValueOnce(ok())
      const { p, sleep } = make(f)
      await p.embedQuery('hi')
      const [a, b] = sleep.mock.calls.map((c) => c[0])
      expect(a).toBeGreaterThanOrEqual(500)
      expect(a).toBeLessThanOrEqual(1500)
      expect(b).toBeGreaterThanOrEqual(1000)
      expect(b).toBeLessThanOrEqual(3000)
    })

    it('passes a timeout signal and retries when it fires', async () => {
      const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
        expect(init?.signal).toBeInstanceOf(AbortSignal)
        if (f.mock.calls.length === 1) {
          await new Promise((_, rej) => init!.signal!.addEventListener('abort', () => rej(init!.signal!.reason)))
        }
        return ok()
      })
      const { p } = make(f, { timeoutMs: 20 })
      await expect(p.embedQuery('hi')).resolves.toEqual([1])
      expect(f).toHaveBeenCalledTimes(2)
    })
  })

  it('is selectable by name', () => {
    expect(getEmbeddingProvider('voyage').id).toBe('voyage:voyage-4:1024')
  })
})
