import { describe, expect, it } from 'vitest'
import nextConfig from '../next.config'
import { SECURITY_HEADERS } from '@/lib/security-headers'

const EXPECTED = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
]

describe('next.config headers()', () => {
  it('applies every security header with exact values through one catch-all source', async () => {
    const rules = await nextConfig.headers!()
    expect(rules).toHaveLength(1)
    // "/:path*" matches "/", "/setup", "/montage" and "/api/..." in Next's path matching.
    expect(rules[0].source).toBe('/:path*')
    expect(rules[0].headers).toEqual(EXPECTED)
    expect(SECURITY_HEADERS).toEqual(EXPECTED)
  })
})
