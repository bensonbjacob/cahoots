import Anthropic from '@anthropic-ai/sdk'

export type KeyCheck = 'valid' | 'rejected' | 'unreachable'

/** Asks Anthropic's models list with the key. A 401/403 means the key is wrong; anything else is a connection problem. */
export async function verifyAnthropicKey(key: string): Promise<KeyCheck> {
  try {
    await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 10_000 }).models.list({ limit: 1 })
    return 'valid'
  } catch (e) {
    const status = (e as { status?: unknown }).status
    return status === 401 || status === 403 ? 'rejected' : 'unreachable'
  }
}
