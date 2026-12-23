import { describe, expect, it } from 'vitest'
import { verifyAnthropicKey } from './verify-key'

// Live checks against Anthropic's models list (free: no tokens are used).
// Skipped unless the key is in the environment, so the normal suite never calls the network:
//   CAHOOTS_TEST_REVOKED_KEY="$OLD_KEY" pnpm vitest run src/lib/setup/verify-key.live.test.ts
//   CAHOOTS_TEST_VALID_KEY="$CAHOOTS_ANTHROPIC_API_KEY" pnpm vitest run src/lib/setup/verify-key.live.test.ts
const revoked = process.env.CAHOOTS_TEST_REVOKED_KEY
const valid = process.env.CAHOOTS_TEST_VALID_KEY

describe('verifyAnthropicKey against the real API', () => {
  it.skipIf(!revoked)('calls a revoked or expired key rejected', async () => {
    expect(await verifyAnthropicKey(revoked!)).toBe('rejected')
  }, 30_000)

  it.skipIf(!valid)('calls a working key valid', async () => {
    expect(await verifyAnthropicKey(valid!)).toBe('valid')
  }, 30_000)

  it.skipIf(!revoked && !valid)('calls a well-formed key Anthropic never issued rejected', async () => {
    expect(await verifyAnthropicKey('sk-ant-api03-' + 'x'.repeat(95))).toBe('rejected')
  }, 30_000)
})
