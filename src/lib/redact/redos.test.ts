import { describe, expect, it } from 'vitest'
import { redact } from './index'
import { RULES } from './rules'

// Hard time bounds catch super-linear backtracking. Linear rules take a few ms
// on these inputs, so the bounds leave plenty of headroom for a slow machine.

const N = 50_000
const BOUND_MS = 200

function timeRule(re: RegExp, input: string): number {
  re.lastIndex = 0
  const t0 = performance.now()
  input.replace(re, '')
  return performance.now() - t0
}

const repeat = (unit: string, n = N) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n)

describe('redact: ReDoS regressions', () => {
  // cf0f0c6: the `NEXT_LINE` look-ahead re-scanned a whole run of literal `\n`
  // escapes at every `\n` inside a value, so a long run followed by ordinary
  // text was quadratic in url_param, CLI flag, env, export and unquoted rules.
  const ESCAPED_NEWLINES = '\\n'.repeat(N)
  const cases: Array<[string, string]> = [
    ['env', `API_KEY=a${ESCAPED_NEWLINES}zz `],
    ['export', `export db_password=a${ESCAPED_NEWLINES}zz `],
    ['unquoted', `token: abc123${ESCAPED_NEWLINES}zz `],
    ['url_param', `?token=a${ESCAPED_NEWLINES}zz `],
    ['cli flag', `--password hunter2pw${ESCAPED_NEWLINES}zz `],
    ['carriage returns', `API_KEY=a${'\\r'.repeat(N)}zz `],
  ]
  for (const [name, input] of cases) {
    it(`stays linear on a long run of literal \\n in a ${name} value`, () => {
      const t0 = performance.now()
      const { text } = redact(input)
      expect(performance.now() - t0).toBeLessThan(BOUND_MS)
      expect(text).toContain('[REDACTED:')
    })
  }

  it('still ends a value at an escaped blank line', () => {
    expect(redact('API_KEY=abc123\\n\\nnext words').text).toBe('API_KEY=[REDACTED:secret]\\n\\nnext words')
  })
})

describe('redact: every rule is linear on pathological input', () => {
  const units = [
    '=', ':', '"', "'", '\\', ' ', '@', '/', '%', 'aB3+/', 'a', 'A1', '\\n', '\\"', '\\\\', 'a.', '\n', '\t',
    'key=', 'password=', 'password: "', "password: '", 'API_KEY=', 'A_KEY', 'export a_key=', '--token ',
    '--a-', 'token: a.', 'key: "', '"key": "', '[REDACTED:', '[REDACTED:x]', 'https://', 'https://u:', 'u:p@',
    'a@b', 'a@b.', 'Cookie: a=', 'machine x ', 'login x ', 'Authorization: ', 'Bearer ', 'secret ', '?token=',
    '&amp;', '\\u0026', 'sk-', 'eyJ', 'eyJa.', '-----BEGIN PRIVATE KEY-----\n', 'env.TOKEN ?? "', '_auth=',
    '1 ', '12 Main ', '555-', 'p\\nq', 'curl -u a:', '-u a:b ', 'mysql -p', 'sshpass -p ', 'docker login -p ', 'password is ',
    'password: ab ', 'eyJaaaaaaaaaa.', 'eyJaaaaaaaaaa.\\n', '10.', '10.0.', '192.168.', '100.64.', 'a.', 'a.b.', 'a-b.', 'ts.net',
    '%40', '&#64;', 'josé', '123-45-', '4111 ', '4111 1111 ', 'Route ', 'County Road ', '12 main ', '12 MAIN ', 'ssh-rsa ',
    'ssh-rsa AAAA', 'MTIzNDU2Nzg5MDEyMzQ1Njc4.', 'sk_', 'secret_', 'tel:', 'Phone:',
  ]
  const prefixes = [
    'password: "', "password: '", 'password=', 'DB_PASSWORD=', 'token: a', 'export pass=', '--password a',
    'https://u:', 'Cookie: a=', '?token=a', 'secret ', 'key: "', 'env.TOKEN ?? "', 'Authorization: ',
    'machine x login y password ', '{"auth": "', 'curl -u user:', 'mysql -u root -p', 'the password is ', 'password: ',
    'eyJaaaaaaaaaa.', 'eyJaaaaaaaaaa.bbbbbbbbbb.', '10.0.0.', 'a.b.',
  ]
  const runs = ['a', 'aB3', '=', '\\', '\\n', '\\r', '"', ' ', '@', '/', '.', 'a.', '[REDACTED:x]', ':']
  const suffixes = ['', ' zz', 'zz=', '(', '"', '===', '@']

  const inputs: Array<[string, string]> = units.map((u) => [`repeat ${JSON.stringify(u)}`, repeat(u)])
  for (const p of prefixes)
    for (const r of runs)
      for (const s of suffixes) inputs.push([`${JSON.stringify(p)} + ${JSON.stringify(r)}* + ${JSON.stringify(s)}`, p + repeat(r) + s])

  RULES.forEach((rule, i) => {
    it(`rule ${i} (${rule.category}) stays under ${BOUND_MS} ms on every input`, () => {
      const slow: string[] = []
      for (const [name, input] of inputs) {
        const ms = timeRule(rule.re, input)
        if (ms > BOUND_MS) slow.push(`${name}: ${ms.toFixed(0)} ms`)
      }
      expect(slow).toEqual([])
    })
  })
})
