import { describe, expect, it } from 'vitest'
import { assertClean, redact } from './index'

// Fake secrets are assembled at runtime so the repo never contains a literal
// that a secret scanner would flag.
const MIX = 'aB3dE5gH7jK9mN2pQ4rS6tU8vW1xY0z'
const fake = (prefix: string, n: number, chars = MIX) => {
  let out = prefix
  for (let i = 0; i < n; i++) out += chars[i % chars.length]
  return out
}
const HEX = '0123456789abcdef'
const UPPER_NUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ234567'

function expectRedacted(input: string, secret: string, category: string) {
  const { text, counts } = redact(input)
  expect(text).not.toContain(secret)
  expect(text).toContain(`[REDACTED:${category}]`)
  expect(counts[category]).toBeGreaterThanOrEqual(1)
  return text
}

function expectUntouched(input: string) {
  const { text, counts } = redact(input)
  expect(text).toBe(input)
  expect(counts).toEqual({})
}

describe('redact: secrets', () => {
  it('redacts a whole private key block', () => {
    const body = fake('', 64) + '\n' + fake('', 64)
    const block =
      '-----BEGIN ' + 'RSA PRIVATE KEY-----\n' + body + '\n-----END ' + 'RSA PRIVATE KEY-----'
    const text = expectRedacted(`key:\n${block}\nafter`, body.split('\n')[0], 'private_key')
    expect(text).toBe('key:\n[REDACTED:private_key]\nafter')
  })

  it('redacts an unterminated private key block (truncated transcript)', () => {
    const body = fake('', 64)
    expectRedacted('-----BEGIN ' + 'OPENSSH PRIVATE KEY-----\n' + body, body, 'private_key')
  })

  it('redacts JWTs, including Supabase-style keys', () => {
    const jwt = 'eyJ' + fake('', 30) + '.eyJ' + fake('', 60) + '.' + fake('', 43)
    expectRedacted(`anon key is ${jwt} ok`, jwt, 'jwt')
    const env = redact(`NEXT_PUBLIC_SUPABASE_ANON_KEY=${jwt}`)
    expect(env.text).toBe('NEXT_PUBLIC_SUPABASE_ANON_KEY=[REDACTED:jwt]')
    expect(env.counts).toEqual({ jwt: 1 })
  })

  const vendorKeys: Array<[string, string]> = [
    ['Anthropic', fake('sk-' + 'ant-api03-', 90)],
    ['OpenAI legacy', fake('sk-', 48)],
    ['OpenAI project', fake('sk-' + 'proj-', 120)],
    ['Stripe live secret', 'sk_' + 'live_' + 'X'.repeat(24)],
    ['Stripe test secret', 'sk_' + 'test_' + fake('', 24)],
    ['Stripe restricted', 'rk_' + 'live_' + fake('', 24)],
    ['Stripe publishable live', 'pk_' + 'live_' + fake('', 24)],
    ['Stripe publishable test', 'pk_' + 'test_' + fake('', 24)],
    ['Stripe webhook', 'whsec_' + fake('', 32)],
    ['GitHub classic', fake('gh' + 'p_', 36)],
    ['GitHub oauth', fake('gh' + 'o_', 36)],
    ['GitHub user-to-server', fake('gh' + 'u_', 36)],
    ['GitHub server', fake('gh' + 's_', 36)],
    ['GitHub refresh', fake('gh' + 'r_', 36)],
    ['GitHub fine-grained', fake('github_' + 'pat_', 82)],
    ['Slack bot', 'xox' + 'b-' + '1234567890-' + fake('', 24)],
    ['Slack user', 'xox' + 'p-' + '1234567890-' + fake('', 24)],
    ['AWS access key id', 'AK' + 'IA' + fake('', 16, UPPER_NUM)],
    ['AWS temp key id', 'AS' + 'IA' + fake('', 16, UPPER_NUM)],
    ['Google API key', 'AI' + 'za' + fake('', 35)],
    ['Resend', 're_' + fake('', 8) + '_' + fake('', 24)],
    ['Voyage', 'pa-' + fake('', 43)],
    ['Twilio API key', 'S' + 'K' + fake('', 32, HEX)],
    ['Twilio account SID', 'A' + 'C' + fake('', 32, HEX)],
  ]

  for (const [name, key] of vendorKeys) {
    it(`redacts ${name} keys`, () => {
      expectRedacted(`here: ${key} done`, key, 'api_key')
      expectRedacted(`"${key}"`, key, 'api_key')
    })
  }

  it('redacts the value of aws_secret_access_key assignments', () => {
    const secret = fake('', 40, MIX + '+/')
    const text = expectRedacted(`aws_secret_access_key = ${secret}\n`, secret, 'aws_secret')
    expect(text).toBe('aws_secret_access_key = [REDACTED:aws_secret]\n')
  })

  it('redacts bearer tokens in Authorization headers', () => {
    const tok = fake('', 40)
    const text = expectRedacted(`curl -H "Authorization: Bearer ${tok}" https://api.example.com`, tok, 'bearer_token')
    expect(text).toContain('Authorization: Bearer [REDACTED:bearer_token]')
    const basic = fake('', 24)
    expectRedacted(`Authorization: Basic ${basic}`, basic, 'bearer_token')
  })

  it('redacts env-style assignment values only', () => {
    expect(redact('FOO_API_KEY=abc123xyz').text).toBe('FOO_API_KEY=[REDACTED:secret]')
    expect(redact('export TOKEN=abcdef').text).toBe('export TOKEN=[REDACTED:secret]')
    expect(redact('DB_PASSWORD="hunter2 ok"').text).toBe('DB_PASSWORD="[REDACTED:secret]"')
    expect(redact('CLIENT_SECRET=plainletters').text).toBe('CLIENT_SECRET=[REDACTED:secret]')
    expect(redact('GOOGLE_CREDENTIALS_JSON=xyz789abc').text).toBe('GOOGLE_CREDENTIALS_JSON=[REDACTED:secret]')
    expect(redact('PGPASSWORD=s3cret psql').text).toBe('PGPASSWORD=[REDACTED:secret] psql')
  })

  it('redacts JSON / code / YAML assignment values', () => {
    expect(redact('{"password": "hunter2!"}').text).toBe('{"password": "[REDACTED:secret]"}')
    expect(redact("const apiKey = 'abcd1234efgh'").text).toBe("const apiKey = '[REDACTED:secret]'")
    expect(redact('  client_secret: s3cretValue9\n').text).toBe('  client_secret: [REDACTED:secret]\n')
    expect(redact('db_passwd=Tr0ub4dor&3').text).toBe('db_passwd=[REDACTED:secret]')
    expect(redact('"refreshToken":"abc.def-123"').text).toBe('"refreshToken":"[REDACTED:secret]"')
  })

  it('redacts credentials in URLs and keeps the host', () => {
    const text = redact('clone https://user:pa55word@example.com/repo.git now').text
    expect(text).toBe('clone https://[REDACTED:url_credentials]@example.com/repo.git now')
  })

  it('redacts postgres connection-string passwords', () => {
    const pw = fake('', 20)
    const text = expectRedacted(
      `DATABASE_URL=postgresql://postgres.abcdefgh:${pw}@aws-0-us-east-1.pooler.example.com:6543/postgres`,
      pw,
      'url_credentials',
    )
    expect(text).toContain('@aws-0-us-east-1.pooler.example.com:6543/postgres')
    expectRedacted(`postgres://postgres:${pw}@127.0.0.1:54322/postgres`, pw, 'url_credentials')
  })

  it('redacts sensitive query params', () => {
    const tok = fake('', 30)
    const cases = ['token', 'key', 'secret', 'sig', 'signature', 'access_token', 'api_key', 'X-Amz-Signature']
    for (const p of cases) {
      const text = expectRedacted(`https://example.com/a?x=1&${p}=${tok}&y=2`, tok, 'url_param')
      expect(text).toContain(`${p}=[REDACTED:url_param]&y=2`)
      expect(text).toContain('?x=1&')
    }
  })

  it('redacts long high-entropy strings next to a secret-ish word', () => {
    const hex = fake('', 64, HEX)
    expectRedacted(`the signing secret is ${hex}`, hex, 'high_entropy')
    const b64 = fake('', 44, MIX + '+/')
    expectRedacted(`webhook signature -> ${b64}=`, b64, 'high_entropy')
  })
})

describe('redact: bypasses found in review of c94aab1', () => {
  const B64 = MIX + '+/'
  const vendor: Array<[string, string]> = [
    ['Supabase secret', 'sb_' + 'secret_' + fake('', 13) + '-' + fake('', 8) + '_' + fake('', 8)],
    ['Supabase publishable', 'sb_' + 'publishable_' + fake('', 22) + '_' + fake('', 8)],
    ['Supabase personal access token', 'sb' + 'p_' + fake('', 40, HEX)],
    ['Supabase oauth token', 'sb' + 'p_oauth_' + fake('', 40, HEX)],
    ['Google OAuth client secret', 'GOC' + 'SPX-' + fake('', 28)],
    ['Google access token', 'ya' + '29.' + fake('', 150)],
    ['Google refresh token', '1/' + '/0' + fake('', 76)],
    ['npm token', 'np' + 'm_' + fake('', 36)],
    ['GitLab token', 'gl' + 'pat-' + fake('', 20)],
    ['Hugging Face token', 'h' + 'f_' + fake('', 34)],
    ['SendGrid key', 'S' + 'G.' + fake('', 22) + '.' + fake('', 43)],
    ['xAI key', 'xa' + 'i-' + fake('', 80)],
    ['Groq key', 'gs' + 'k_' + fake('', 52)],
    ['Shopify token', 'shp' + 'at_' + fake('', 32, HEX)],
    ['Mapbox token', 'p' + 'k.eyJ' + fake('', 40) + '.' + fake('', 22)],
    ['Stripe 107-char live key', 'sk_' + 'live_' + fake('', 99)],
    ['Telegram bot token', '1234567890:' + 'AA' + fake('', 33)],
  ]
  for (const [name, key] of vendor) {
    it(`redacts ${name} keys in prose, quotes and after a literal \\n`, () => {
      expectRedacted(`here: ${key} done`, key, 'api_key')
      expectRedacted(`"${key}"`, key, 'api_key')
      expectRedacted(`line one\\n${key}\\nline three`, key, 'api_key')
    })
  }

  it('redacts a Telegram token inside a bot URL', () => {
    const tok = '1234567890:' + 'AA' + fake('', 33)
    expectRedacted(`curl https://api.telegram.org/bot${tok}/sendMessage`, tok, 'api_key')
  })

  it('redacts Slack and Discord webhook URL secrets but keeps the host', () => {
    const slack = 'T' + fake('', 10, UPPER_NUM) + '/B' + fake('', 10, UPPER_NUM) + '/' + fake('', 24)
    const t1 = expectRedacted(`post to https://hooks.slack.com/services/${slack} ok`, slack, 'webhook')
    expect(t1).toContain('https://hooks.slack.com/services/')
    const disc = '123456789012345678/' + fake('', 68)
    const t2 = expectRedacted(`https://discord.com/api/webhooks/${disc}`, disc, 'webhook')
    expect(t2).toContain('https://discord.com/api/webhooks/')
  })

  it('redacts a vendor key wrapped onto the next line', () => {
    const head = fake('sk-' + 'ant-api03-', 60)
    const tail = fake('', 30, 'Q7wE4rT1yU9')
    const text = expectRedacted(`ANTHROPIC_API_KEY=${head}\n${tail}\nnext line`, head, 'api_key')
    expect(text).not.toContain(tail)
    expect(text).toContain('next line')
    const t2 = expectRedacted(`key: ${head}\n${tail}\n`, head, 'api_key')
    expect(t2).not.toContain(tail)
  })

  it('redacts URL credentials whose password contains @ or /', () => {
    const tail = fake('', 12)
    for (const pw of ['p@' + tail, 'ab/' + tail, 'x@y/' + tail + ':z']) {
      const text = expectRedacted(
        `DATABASE_URL=postgres://postgres:${pw}@db.example.com:5432/postgres`,
        tail,
        'url_credentials',
      )
      expect(text).toContain('@db.example.com:5432/postgres')
    }
    const text = expectRedacted(`https://someone@example.org:${tail}@git.example.com/repo.git`, tail, 'url_credentials')
    expect(text).toContain('@git.example.com/repo.git')
  })

  it('redacts quoted secrets that contain spaces (JSON, YAML, JS)', () => {
    expect(redact('{"password": "correct horse battery"}').text).toBe('{"password": "[REDACTED:secret]"}')
    expect(redact("client_secret: 'two words here'").text).toBe("client_secret: '[REDACTED:secret]'")
    expect(redact('  db_password: "hunter two"\n').text).toBe('  db_password: "[REDACTED:secret]"\n')
    expect(redact('apiKey: `abc def ghi`').text).toBe('apiKey: `[REDACTED:secret]`')
  })

  it('redacts camelCase apiKey / clientSecret / accessToken values', () => {
    expect(redact('apiKey: "abc def"').text).toBe('apiKey: "[REDACTED:secret]"')
    expect(redact("clientSecret = 'hunter two'").text).toBe("clientSecret = '[REDACTED:secret]'")
    expect(redact('accessToken: abc123def456').text).toBe('accessToken: [REDACTED:secret]')
    expect(redact('{ accessToken="xy1 z2" }').text).toBe('{ accessToken="[REDACTED:secret]" }')
    expect(redact('const clientSecret="Tr0ub4dor"').text).toBe('const clientSecret="[REDACTED:secret]"')
  })

  it('does not leak the tail of a quoted secret containing the other quote char', () => {
    const text = redact(`{"password": "ab'cd${fake('', 8)}"}`).text
    expect(text).toBe('{"password": "[REDACTED:secret]"}')
    const t2 = redact(`{"password": "ab\\"cd${fake('', 8)}"}`).text
    expect(t2).toBe('{"password": "[REDACTED:secret]"}')
  })

  it('redacts escaped (double-encoded) JSON secrets', () => {
    expect(redact('{\\"password\\": \\"hunter two\\"}').text).toBe('{\\"password\\": \\"[REDACTED:secret]\\"}')
    expect(redact('\\"apiKey\\":\\"abcd1234\\"').text).toBe('\\"apiKey\\":\\"[REDACTED:secret]\\"')
    const tok = fake('', 40)
    expectRedacted(`{\\"Authorization\\": \\"Bearer ${tok}\\"}`, tok, 'bearer_token')
  })

  it('redacts .env lines inside double-encoded strings with literal \\n', () => {
    const sk = 'sk_' + 'live_' + fake('', 24)
    const input = `"content": "API_KEY=abcdef\\nDB_PASSWORD=hunter\\nSTRIPE=${sk}\\nPORT=3000"`
    const { text } = redact(input)
    expect(text).not.toContain('abcdef')
    expect(text).not.toContain('hunter')
    expect(text).not.toContain(sk)
    expect(text).toContain('\\nPORT=3000"')
    expect(text).toContain('API_KEY=[REDACTED:secret]\\nDB_PASSWORD=[REDACTED:secret]\\n')
  })

  it('redacts lowercase and mixed-case export assignments', () => {
    expect(redact('export db_password=hunter').text).toBe('export db_password=[REDACTED:secret]')
    expect(redact('export Api_Key="some value"').text).toBe('export Api_Key="[REDACTED:secret]"')
    expect(redact('SMTP_PASS=hunter').text).toBe('SMTP_PASS=[REDACTED:secret]')
    expect(redact('NPM_AUTH=abcdef').text).toBe('NPM_AUTH=[REDACTED:secret]')
  })

  it('redacts curl header secrets', () => {
    const v = fake('', 32)
    expectRedacted(`curl -H 'apikey: ${v}' https://x.example.co`, v, 'secret')
    expectRedacted(`curl -H "x-api-key: ${v}"`, v, 'secret')
    expectRedacted(`curl -H "Authorization: ${v}"`, v, 'bearer_token')
    const sess = fake('', 24)
    const t = expectRedacted(`curl -H 'Cookie: session=${sess}; theme=dark' https://x.example.co`, sess, 'cookie')
    expect(t).toContain("' https://x.example.co")
  })

  it('redacts PGP private key blocks', () => {
    const body = fake('', 64)
    expectRedacted(
      '-----BEGIN ' + 'PGP PRIVATE KEY BLOCK-----\n\n' + body + '\n-----END ' + 'PGP PRIVATE KEY BLOCK-----',
      body,
      'private_key',
    )
  })

  it('redacts .netrc passwords', () => {
    const pw = 'hunter'
    expect(redact(`machine api.example.com login someone password ${pw}`).text).toBe(
      'machine api.example.com login someone password [REDACTED:secret]',
    )
    expect(redact(`machine api.example.com\n  login someone\n  password ${pw}\n`).text).toBe(
      'machine api.example.com\n  login someone\n  password [REDACTED:secret]\n',
    )
  })

  it('redacts npm and docker auth', () => {
    const b64 = fake('', 24, B64) + '=='
    expectRedacted(`_auth=${b64}`, b64, 'secret')
    expectRedacted(`//registry.npmjs.org/:_auth=${b64}`, b64, 'secret')
    const npm = 'np' + 'm_' + fake('', 36)
    expectRedacted(`//registry.npmjs.org/:_authToken=${npm}`, npm, 'api_key')
    const docker = fake('', 20, B64) + '='
    expectRedacted(`{"auths": {"https://index.docker.io/v1/": {"auth": "${docker}"}}}`, docker, 'secret')
  })

  it('redacts OAuth codes and tokens in URL fragments and escaped query strings', () => {
    const v = fake('', 30)
    expectRedacted(`http://localhost:3000/callback?code=${v}&state=xyz`, v, 'url_param')
    expectRedacted(`http://localhost:3000/cb#access_token=${v}&type=bearer`, v, 'url_param')
    expectRedacted(`<a href="https://x.example.co/a?b=1&amp;token=${v}">`, v, 'url_param')
    expectRedacted(`"https://x.example.co/a?b=1\\u0026token=${v}"`, v, 'url_param')
  })

  it('redacts CLI flag secrets', () => {
    expect(redact('supabase link --password hunter2pw').text).toBe('supabase link --password [REDACTED:secret]')
    expect(redact('vercel deploy --token abcdefgh').text).toBe('vercel deploy --token [REDACTED:secret]')
    expect(redact("cmd --api-key 'some value'").text).toBe("cmd --api-key '[REDACTED:secret]'")
  })

  it('redacts high-entropy values under a bare `key` name', () => {
    const v = fake('', 32)
    expectRedacted(`key: '${v}'`, v, 'secret')
    expectRedacted(`{"key": "${v}"}`, v, 'secret')
  })

  it('redacts hard-coded fallbacks for secret-named env lookups', () => {
    const v = fake('', 36)
    expectRedacted(`let k = ProcessInfo.processInfo.environment["SUPABASE_SERVICE_ROLE_KEY"] ?? "${v}"`, v, 'secret')
    expectRedacted(`const k = process.env.API_KEY || 'abc123def456'`, 'abc123def456', 'secret')
    expectRedacted(`key = os.environ.get("API_KEY", "abc123def456")`, 'abc123def456', 'secret')
    expectRedacted(`key = os.getenv('STRIPE_SECRET', '${v}')`, v, 'secret')
  })

  it('redacts nodemailer-style pass values', () => {
    expect(redact("auth: { user: 'me', pass: 'hunter2x' }").text).toBe("auth: { user: 'me', pass: '[REDACTED:secret]' }")
  })
})

describe('redact: bypass fixes keep code intact', () => {
  const clean = [
    'http://localhost:3000/@scope/pkg',
    'https://registry.npmjs.org:443/@supabase/supabase-js',
    'echo $TOKEN | docker login --password-stdin -u someone',
    'claude --max-tokens 4096',
    '<li key="item-1">one</li>',
    "{ key: 'name', label: 'Name' }",
    '{"auth": true, "storage": "local"}',
    '"auth": "supabase"',
    'auth: authOptions,',
    'type Props = { apiKey: string; accessToken?: string }',
    'if (password === confirm) return',
    'NEXTAUTH_URL=http://localhost:3000',
    'use the --token flag',
    'https://hooks.slack.com/services',
    'const t = process.env.TOKEN ?? ""',
    "const t = options.token || 'default'",
    'const keys = ["token", "password"]',
  ]
  for (const input of clean) {
    it(`leaves alone: ${input.slice(0, 60)}`, () => expectUntouched(input))
  }
})

describe('redact: findings from review of a576975', () => {
  const tail = fake('', 12)

  describe('control regressions vs c94aab1', () => {
    it('redacts URL credentials before a bracketed IPv6 host', () => {
      for (const pw of ['hunter2', 'C0mplex!pass', '12345678', 'abc' + tail]) {
        const text = expectRedacted(`postgres://user:${pw}@[::1]:5432/db`, pw, 'url_credentials')
        expect(text).toContain('@[::1]:5432/db')
      }
    })

    it('redacts URL passwords longer than 256 characters', () => {
      const pw = fake('', 1100)
      expectRedacted(`postgres://user:${pw}@db.example.com/x`, pw, 'url_credentials')
    })

    it('keeps backslashes and mid-value \\n inside the secret', () => {
      for (const input of [
        `password=abc\\ndef${tail}`,
        `password: abc\\ndef${tail}`,
        `--password=abc\\ndef${tail}`,
        `export password=abc\\ndef${tail}`,
        `token: ab\\cd${tail}`,
        `API_KEY=ab\\\\cd${tail}`,
        `https://x.example.co/a?token=ab\\cd${tail}&x=1`,
        `https://x.example.co/a?password=abc\\ndef${tail}&x=1`,
      ]) {
        expect(redact(input).text, input).not.toContain(tail)
      }
    })

    it('redacts quoted secrets that end in a backslash', () => {
      expect(redact(`{"password":"${tail}\\"}`).text).toBe('{"password":"[REDACTED:secret]"}')
      expect(redact(`password: '${tail}\\' end`).text).toBe("password: '[REDACTED:secret]' end")
      expect(redact(`DB_PASSWORD="C:\\${tail}\\"`).text).toBe('DB_PASSWORD="[REDACTED:secret]"')
    })

    it('keeps a mid-value # inside env secrets', () => {
      expect(redact(`DB_PASSWORD=abc#${tail}`).text).toBe('DB_PASSWORD=[REDACTED:secret]')
      expect(redact(`export password=abc#${tail}`).text).toBe('export password=[REDACTED:secret]')
      expect(redact('API_KEY= # unset').text).toBe('API_KEY= # unset')
    })
  })

  describe('fail-open accept guards', () => {
    it('redacts values that merely contain placeholder-looking text', () => {
      for (const input of [
        `DB_PASSWORD=${tail}[REDACTED:x]`,
        `export DB_PASSWORD=${tail}[REDACTED:x]`,
        `{"password": "${tail}[REDACTED:x]"}`,
        `password='${tail} [REDACTED:x]'`,
        `API_KEY=[REDACTED:x]${tail}`,
        `{"password": "[REDACTED:x] ${tail}"}`,
        `--password=${tail}[REDACTED:x]`,
        `https://x.example.co/a?token=[REDACTED:x]${tail}`,
      ]) {
        expect(redact(input).text, input).not.toContain(tail)
      }
    })

    it('redacts the rest of a quoted value when an earlier rule took part of it', () => {
      const sk = 'sk_' + 'live_' + fake('', 24)
      const text = redact(`{"password": "Hunter${tail} ${sk}"}`).text
      expect(text).not.toContain(tail)
      expect(text).not.toContain(sk)
    })

    it('redacts numeric passwords and PINs', () => {
      expect(redact('DB_PASSWORD=123456').text).toBe('DB_PASSWORD=[REDACTED:secret]')
      expect(redact('password: 123456').text).toBe('password: [REDACTED:secret]')
      expect(redact('admin_pwd=2468').text).toBe('admin_pwd=[REDACTED:secret]')
    })

    it('redacts secrets containing a dot instead of treating them as code', () => {
      expect(redact('password: Tr0ub4dor.final').text).toBe('password: [REDACTED:secret]')
      expect(redact('token: abc.123def').text).toBe('token: [REDACTED:secret]')
    })

    it('still leaves counts, limits and code expressions alone', () => {
      for (const input of [
        'TOKEN_LIMIT=100',
        'KEY_TTL=3600',
        'MAX_TOKENS=4096',
        'max_tokens: 4096',
        'const password = process.env.DB_PASSWORD',
        'token: session.access_token,',
        'secret: getSecret(),',
        'DEBUG_TOKENS=true',
      ]) {
        expectUntouched(input)
      }
    })
  })

  describe('partial leaks', () => {
    it('redacts values containing `=` in full', () => {
      for (const input of [`token: abc123=def${tail}`, `--apiKey=abc123=def${tail}`, `client_secret = abc123=def${tail}`]) {
        expect(redact(input).text, input).not.toContain(tail)
      }
    })

    it('redacts very long unquoted and cookie values in full', () => {
      const long = fake('', 3000)
      for (const input of [`token: ${long}`, `curl -H 'Cookie: sb-x-auth-token=base64-${long}'`]) {
        const text = redact(input).text
        expect(text, input.slice(0, 30)).not.toContain(long.slice(-40))
      }
    })
  })

  it('stays idempotent on the finding corpus', () => {
    const corpus = [
      `postgres://user:p${tail}@[::1]:5432/db`,
      `password: abc\\ndef${tail} and API_KEY=[REDACTED:x]${tail}`,
      `{"password": "Hunter${tail} ${'sk_' + 'live_' + fake('', 24)}"}`,
      `const k = env.TOKEN ?? "me jane@example.com"`,
      'DB_PASSWORD=123456 token: Tr0ub4dor.final',
      `token: abc123=def${tail} Cookie: a=${fake('', 3000)}`,
    ].join('\n')
    const first = redact(corpus)
    const second = redact(first.text)
    expect(second.text).toBe(first.text)
    expect(second.counts).toEqual({})
  })
})

describe('redact: personal info', () => {
  it('redacts emails', () => {
    const text = redact('mail jane.doe+test@example.com and ops@mail.example.co.uk.').text
    expect(text).toBe('mail [REDACTED:email] and [REDACTED:email].')
    expect(redact('a@example.com').counts).toEqual({ email: 1 })
  })

  it('redacts US phone numbers in common formats', () => {
    for (const phone of [
      '555-555-5555',
      '555.555.5555',
      '(555) 555-5555',
      '(555)555-5555',
      '+1 555 555 5555',
      '+1-555-555-5555',
      '+1 (555) 555-5555',
      '1-555-555-5555',
      '+15555555555',
    ]) {
      const { text, counts } = redact(`call ${phone} today`)
      expect(text, phone).toBe('call [REDACTED:phone] today')
      expect(counts).toEqual({ phone: 1 })
    }
  })

  it('redacts a bare 10-digit US number and a PO box', () => {
    expect(redact('text me at 5125550147 tonight').text).toBe('text me at [REDACTED:phone] tonight')
    expect(redact('mail it to PO Box 1234 please').text).toBe('mail it to [REDACTED:address] please')
    expect(redact('mail it to P.O. Box 77').text).toBe('mail it to [REDACTED:address]')
  })

  it('leaves 10-digit numbers that cannot be US phones alone', () => {
    for (const s of ['ts 1765172400 ok', 'id 0123456789 ok', 'n 51255501470 ok', 'sha a5125550147b', 'v 2125550147.5']) {
      expect(redact(s).text, s).toBe(s)
    }
  })

  it('redacts US street addresses', () => {
    for (const [input, expected] of [
      ['ship to 123 Main St today', 'ship to [REDACTED:address] today'],
      ['at 4567 Oak Avenue, Apt 4B, Springfield, IL 62704.', 'at [REDACTED:address].'],
      ['1600 Pennsylvania Ave NW, Washington, DC 20500', '[REDACTED:address]'],
      ['42 West Elm Road', '[REDACTED:address]'],
      ['9 Cherry Tree Ln', '[REDACTED:address]'],
      ['77 Sunset Blvd Suite 200', '[REDACTED:address]'],
      ['10 Downing Court', '[REDACTED:address]'],
      ['5 N Lake Dr', '[REDACTED:address]'],
      ['300 Crow Way, Austin, TX 78701-1234', '[REDACTED:address]'],
      ['8 Market Pl #3', '[REDACTED:address]'],
    ]) {
      expect(redact(input).text, input).toBe(expected)
    }
  })
})

describe('redact: false positives', () => {
  const clean = [
    'commit 4944699c1f0d8a2b3e5f60718293a4b5c6d7e8f9 by someone',
    '4944699c1f0d8a2b3e5f60718293a4b5c6d7e8f9',
    'fixed in 4944699 and 0361fe3a',
    'id 123e4567-e89b-12d3-a456-426614174000 ok',
    'installed next@16.4.0, react@19.3.0 and @supabase/supabase-js@2.117.3',
    '"typescript": "^5.6.2", "vitest": "~4.1.11"',
    'v1.2.3 and 10.200.3000 and 2.0.0-beta.1',
    '/Users/someone/Developer/lanternfish/src/lib/redact/index.ts',
    'src/app/components/VeryLongComponentNameForTesting/index.tsx',
    'C:\\Users\\someone\\project\\file.ts',
    '2026-10-13T22:15:03.123Z',
    '2026-10-13 22:15:03+01:00',
    'color: #ff00aa; background: #fff; border-color: rgb(255, 0, 170);',
    'const token = await getToken()',
    'function verify(token: string, key: CryptoKey) {}',
    'max_tokens: 4096, input_tokens: 1234, output_tokens: 98765',
    'MAX_TOKENS=4096',
    '<input type="password" name="password" autoComplete="current-password" />',
    '{items.map((item) => <li key={item.id}>{item.name}</li>)}',
    'const password = process.env.DB_PASSWORD',
    'listening on http://localhost:3000 and 127.0.0.1:54321',
    'error at src/app/page.tsx:42:17',
    'epoch 1760400000 and 1760400000123 ms',
    'logo@2x.png and icon@3x.webp',
    'git@github.com:someone/lanternfish.git',
    '"integrity": "sha512-' + fake('', 86, MIX + '+/') + '=="',
    'sha256 checksum ' + fake('', 64, HEX),
    'the key insight is that tokens are cheap',
    'Step 3 Click Next',
    'Process took 1234 ms, 5678 rows, 9012 bytes',
    'price $1,234.56 on 10/13/2026',
    'https://example.com/search?q=hello&page=2',
    'the monkey said hello',
    'Error: Invalid API key provided. Check your settings.',
  ]
  for (const input of clean) {
    it(`leaves alone: ${input.slice(0, 60)}`, () => expectUntouched(input))
  }
})

describe('redact: idempotence and counts', () => {
  const jwt = 'eyJ' + fake('', 30) + '.eyJ' + fake('', 60) + '.' + fake('', 43)
  const corpus = [
    '-----BEGIN ' + 'PRIVATE KEY-----\n' + fake('', 64) + '\n-----END ' + 'PRIVATE KEY-----',
    `SUPABASE_SERVICE_ROLE_KEY=${jwt}`,
    `ANTHROPIC_API_KEY=${fake('sk-' + 'ant-api03-', 90)}`,
    `stripe ${'sk_' + 'live_' + 'X'.repeat(24)} key`,
    `Authorization: Bearer ${fake('', 40)}`,
    `postgres://postgres:${fake('', 20)}@127.0.0.1:54322/postgres`,
    `https://example.com/cb?access_token=${fake('', 30)}&state=ok`,
    'email jane@example.com phone (555) 555-5555',
    'lives at 123 Main St, Springfield, IL 62704',
    `secret ${fake('', 64, HEX)}`,
    `{"password": "hunter2!"}`,
    `aws_secret_access_key=${fake('', 40, MIX + '+/')}`,
    `${fake('sk-' + 'ant-api03-', 90)} ${fake('', 64, HEX)}`,
    'commit 4944699c1f0d8a2b3e5f60718293a4b5c6d7e8f9',
  ].join('\n')
  const extra = [
    '{\\"password\\": \\"hunter two\\"}',
    'API_KEY=abcdef\\nDB_PASSWORD=hunter\\n',
    'machine h.example.com login a@example.com password hunter',
    `postgres://u:p@x/${fake('', 12)}@db.example.com:5432/pg`,
    "curl -H 'Cookie: session=" + fake('', 24) + "' -H 'apikey: " + fake('', 32) + "'",
    `{"token": "Bearer ${fake('', 40)}", "password": "a [x] b"}`,
    `key: '${fake('', 32)}' and ${'sb_' + 'secret_' + fake('', 13) + '-' + fake('', 8) + '_' + fake('', 8)}`,
    `export db_password=hunter --password hunter2pw ?code=${fake('', 20)}`,
  ].join('\n')

  it('is idempotent on the bypass corpus', () => {
    const first = redact(extra)
    const second = redact(first.text)
    expect(second.text).toBe(first.text)
    expect(second.counts).toEqual({})
  })

  it('is idempotent with zero counts on the second pass', () => {
    const first = redact(corpus)
    const second = redact(first.text)
    expect(second.text).toBe(first.text)
    expect(second.counts).toEqual({})
  })

  it('counts each category', () => {
    const { counts } = redact(corpus)
    expect(counts.private_key).toBe(1)
    expect(counts.jwt).toBe(1)
    expect(counts.api_key).toBe(3)
    expect(counts.bearer_token).toBe(1)
    expect(counts.url_credentials).toBe(1)
    expect(counts.url_param).toBe(1)
    expect(counts.email).toBe(1)
    expect(counts.phone).toBe(1)
    expect(counts.address).toBe(1)
    expect(counts.high_entropy).toBe(1)
    expect(counts.secret).toBe(1)
    expect(counts.aws_secret).toBe(1)
    expect(counts.private_key + counts.jwt).toBe(2)
  })

  it('returns an empty counts object for clean text', () => {
    expect(redact('').counts).toEqual({})
    expect(redact('hello world').counts).toEqual({})
  })
})

describe('assertClean', () => {
  it('throws on dirty text without echoing the secret', () => {
    const key = 'sk_' + 'live_' + 'X'.repeat(24)
    expect(() => assertClean(`pay with ${key}`)).toThrow(/api_key/)
    try {
      assertClean(`pay with ${key}`)
    } catch (e) {
      expect(String((e as Error).message)).not.toContain(key)
    }
    expect(() => assertClean('reach me at jane@example.com')).toThrow(/email/)
  })

  it('passes clean text and redacted output', () => {
    expect(() => assertClean('just some code: const x = 1')).not.toThrow()
    const dirty = `mail jane@example.com key ${fake('gh' + 'p_', 36)}`
    expect(() => assertClean(redact(dirty).text)).not.toThrow()
  })
})

describe('redact: performance', () => {
  it('redacts 5 MB of mixed text in under 2 s', () => {
    const jwt = 'eyJ' + fake('', 30) + '.eyJ' + fake('', 60) + '.' + fake('', 43)
    const block = [
      'const result = await fetch(`https://api.example.com/v1/items?page=${page}`)',
      '2026-10-13T22:15:03.123Z commit 4944699c1f0d8a2b3e5f60718293a4b5c6d7e8f9',
      `"integrity": "sha512-${fake('', 86, MIX + '+/')}=="`,
      `contact jane@example.com or 555-555-5555, token ${jwt}`,
      'a'.repeat(300) + ' ' + 'x_y-z.'.repeat(50),
      'The quick brown fox jumps over 13 lazy dogs at 123 Main St.',
      fake('', 500, MIX + '+/'),
    ].join('\n')
    let big = ''
    while (big.length < 5 * 1024 * 1024) big += block + '\n'
    const t0 = performance.now()
    const { counts } = redact(big)
    const elapsed = performance.now() - t0
    expect(counts.jwt).toBeGreaterThan(1000)
    expect(elapsed).toBeLessThan(2000)
  })
})

describe('redact: gap fixes (2026-12)', () => {
  const gone = (input: string, secret: string, category: string) => {
    const { text, counts } = redact(input)
    expect(text, input).not.toContain(secret)
    expect(counts[category], input).toBeGreaterThanOrEqual(1)
    expect(redact(text).text, 'idempotent').toBe(text)
    return text
  }

  it('catches phones and addresses after a literal escape or a colon', () => {
    gone('x\\n205-555-0142', '555-0142', 'phone')
    gone('x\\t2055550142', '2055550142', 'phone')
    gone('tel:+12055550142', '2055550142', 'phone')
    gone('Phone:205-555-0142', '555-0142', 'phone')
    gone('x\\n123 Main Street', 'Main Street', 'address')
  })

  it('catches addresses in any case and more street words', () => {
    gone('my address is 123 main street', 'main street', 'address')
    gone('ship to 123 MAIN ST now', 'MAIN ST', 'address')
    gone('at 12 Oak Alley', 'Oak Alley', 'address')
    gone('at 12 Pine Trail', 'Pine Trail', 'address')
    gone('at 12 Elm Loop', 'Elm Loop', 'address')
    gone('at 12 Elm Path', 'Elm Path', 'address')
    gone('at 12 Fox Run', 'Fox Run', 'address')
    gone('at 12 Fox Cove', 'Fox Cove', 'address')
    gone('at 12 Fox Crossing', 'Fox Crossing', 'address')
    gone('at 12 Fox Row', 'Fox Row', 'address')
    gone('at 12 Fox Walk', 'Fox Walk', 'address')
    gone('at 12 Fox Square', 'Fox Square', 'address')
    expect(gone('near Route 9 today', 'Route 9', 'address')).toBe('near [REDACTED:address] today')
    expect(gone('at County Road 12 now', 'Road 12', 'address')).toBe('at [REDACTED:address] now')
  })

  it('leaves ordinary prose with numbers and path-like words alone', () => {
    expectUntouched('run 3 tests and then step 2 path to the loop')
    expectUntouched('we ran 3 times, 12 files in a row')
    expectUntouched('see section 4 of the guide, 10 more steps to go')
  })

  it('redacts credentials in CLI forms', () => {
    const sid = 'AC' + fake('', 32, HEX)
    const tok = fake('', 32, HEX)
    gone(`curl -u ${sid}:${tok} https://api.example.com`, tok, 'secret')
    gone('curl -u admin:supersecret123 https://example.com', 'supersecret123', 'secret')
    gone('mysql -uroot -pPASSWORD123 db', 'PASSWORD123', 'secret')
    gone('sshpass -p PASSWORD123 ssh host', 'PASSWORD123', 'secret')
    gone('docker login -u name -p PASSWORD123', 'PASSWORD123', 'secret')
    gone('the password is hunter2xyz ok', 'hunter2xyz', 'secret')
    gone('password: correct horse battery', 'correct horse battery', 'secret')
  })

  it('redacts a JWT split by a newline or literal backslash-n', () => {
    const a = 'eyJ' + fake('', 30)
    const b = 'eyJ' + fake('', 40)
    const c = fake('', 43)
    gone(`${a}.\n${b}.${c}`, b, 'jwt')
    gone(`${a}.\\n${b}.${c}`, b, 'jwt')
    gone(`${a}.${b}.\n${c}`, c, 'jwt')
  })

  const extra: Array<[string, string]> = [
    ['ElevenLabs', 'sk_' + fake('', 40, HEX)],
    ['Notion ntn', fake('ntn_', 46)],
    ['Notion secret', fake('secret_', 43)],
    ['Linear', fake('lin_api_', 40)],
    ['PyPI', fake('pypi-', 70)],
    ['DigitalOcean', 'dop_v1_' + fake('', 64, HEX)],
    ['Sentry', fake('sntrys_', 60)],
    ['Render', fake('rnd_', 24)],
    ['Netlify', fake('nfp_', 30)],
    ['Replicate', fake('r8_', 37)],
    ['Perplexity', fake('pplx-', 40)],
    ['Tavily', fake('tvly-', 32)],
    ['PlanetScale', fake('pscale_tkn_', 43)],
    ['Vercel blob', fake('vercel_blob_rw_', 40)],
    ['Discord bot', 'MTIzNDU2Nzg5MDEyMzQ1Njc4.' + fake('', 6) + '.' + fake('', 27)],
    ['ssh ed25519', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA' + fake('', 40) + ' me@host'],
    ['ssh rsa', 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQ' + fake('', 80, MIX + '+/')],
  ]
  for (const [name, key] of extra)
    it(`redacts a ${name} key`, () => {
      gone(`use ${key} here`, key.split(' ')[1] ?? key, 'api_key')
      gone(`k=\n${key}\n`, key.split(' ')[1] ?? key, 'api_key')
    })

  it('does not mistake vendor-like words for keys', () => {
    expectUntouched('the secret_santa list and r8_ prefix and rnd_ seed')
    expectUntouched('see pypi-simple and a render_target value')
  })

  it('redacts private network identifiers and leaves public ones alone', () => {
    for (const ip of ['10.0.4.17', '172.16.0.5', '172.31.255.1', '192.168.1.20', '100.64.0.1', '100.127.255.254'])
      gone(`ssh to ${ip} now`, ip, 'network')
    for (const host of ['mac.tail1234.ts.net', 'printer.local', 'db.internal', 'nas.lan'])
      gone(`open http://${host}:8080/x`, host, 'network')
    expectUntouched('ping 8.8.8.8 and 127.0.0.1 and localhost and 172.32.0.1 and 100.128.0.1 and 192.169.1.1')
    expectUntouched('version 1.2.3.4 and 11.0.4.17')
  })

  it('redacts encoded and unicode emails', () => {
    gone('mail jane%40example.com now', 'jane', 'email')
    gone('mail jane&#64;example.com now', 'jane', 'email')
    gone('mail josé@example.com now', 'josé', 'email')
  })

  it('redacts dashed SSNs and Luhn-valid card numbers', () => {
    gone('ssn 123-45-6789 ok', '6789', 'ssn')
    gone('card 4111 1111 1111 1111 ok', '4111 1111', 'card')
    gone('card 4111-1111-1111-1111 ok', '1111-1111', 'card')
    gone('amex 3782 822463 10005 ok', '822463', 'card')
    expectUntouched('ids 1234 5678 9012 3456 and 000-12-345')
  })
})
