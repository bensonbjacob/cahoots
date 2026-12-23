import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertClean } from '@/lib/redact'
import { chunkCommit, chunkNote, chunkSession, scrubHome } from './chunk'
import type { GitCommit, TranscriptMessage } from '@/lib/types'

const fakeKey = 'sk_live_' + 'Q'.repeat(30)

function msg(p: Partial<TranscriptMessage>): TranscriptMessage {
  return {
    sessionId: 's1',
    project: 'Lighthouse',
    cwd: '/x/Developer/Lighthouse',
    timestamp: '2026-09-01T10:00:00.000Z',
    role: 'assistant',
    kind: 'text',
    text: '',
    sourcePath: '/tmp/s1.jsonl',
    line: 1,
    ...p,
  }
}

describe('chunkSession', () => {
  it('starts a new chunk at each human prompt', () => {
    const chunks = chunkSession([
      msg({ role: 'user', kind: 'prompt', text: 'fix the login bug' }),
      msg({ text: 'Looking at the auth handler.' }),
      msg({ role: 'user', kind: 'prompt', text: 'now add tests', timestamp: '2026-09-01T11:00:00.000Z' }),
      msg({ text: 'Added three tests.' }),
    ])
    expect(chunks).toHaveLength(2)
    expect(chunks[0].content).toContain('USER: fix the login bug')
    expect(chunks[0].content).toContain('CLAUDE: Looking at the auth handler.')
    expect(chunks[1].content).toContain('USER: now add tests')
    expect(chunks[1].occurredAt).toBe('2026-09-01T11:00:00.000Z')
    expect(chunks.map((c) => c.ordinal)).toEqual([0, 1])
  })

  it('redacts before truncating, so a secret cut at the cap cannot leak a fragment', () => {
    const longResult = 'x'.repeat(790) + ' ' + fakeKey + ' trailing'
    const [c] = chunkSession([
      msg({ role: 'user', kind: 'prompt', text: 'deploy' }),
      msg({ role: 'user', kind: 'tool_result', toolName: 'Bash', text: longResult }),
    ], { includeToolResults: true })
    expect(c.content).not.toContain('sk_live_')
    expect(c.content).not.toContain('QQQQ')
  })

  it('redacts secrets and reports counts', () => {
    const [c] = chunkSession([msg({ role: 'user', kind: 'prompt', text: `use ${fakeKey} and mail dev@example.com` })])
    expect(c.content).not.toContain(fakeKey)
    expect(c.content).not.toContain('dev@example.com')
    expect(c.redactionCounts.api_key).toBe(1)
    expect(c.redactionCounts.email).toBe(1)
  })

  it('drops tool output by default but keeps a short label for the call', () => {
    const [c] = chunkSession([
      msg({ role: 'user', kind: 'prompt', text: 'run it' }),
      msg({ kind: 'tool_use', toolName: 'Bash', text: 'Bash ' + 'y'.repeat(500) }),
      msg({ role: 'user', kind: 'tool_result', toolName: 'Bash', text: 'COMMAND OUTPUT HERE' }),
    ])
    expect(c.content).toContain('TOOL Bash')
    expect(c.content).not.toContain('COMMAND OUTPUT HERE')
    expect(c.content.length).toBeLessThan(200)
  })

  it('drops noisy read-only tool output even when results are included', () => {
    const [c] = chunkSession([
      msg({ role: 'user', kind: 'prompt', text: 'look at the file' }),
      msg({ kind: 'tool_use', toolName: 'Read', text: 'Read {"file_path":"/a.ts"}' }),
      msg({ role: 'user', kind: 'tool_result', toolName: 'Read', text: 'FILE CONTENTS HERE' }),
    ], { includeToolResults: true })
    expect(c.content).toContain('TOOL Read')
    expect(c.content).not.toContain('FILE CONTENTS HERE')
  })

  it('splits long turns into windows under maxChars', () => {
    const chunks = chunkSession(
      [
        msg({ role: 'user', kind: 'prompt', text: 'go' }),
        ...Array.from({ length: 20 }, (_, i) => msg({ text: `step ${i} ` + 'word '.repeat(60) })),
      ],
      { maxChars: 1000 },
    )
    expect(chunks.length).toBeGreaterThan(3)
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(1000)
  })

  it('returns nothing for an empty session', () => {
    expect(chunkSession([])).toEqual([])
  })
})

describe('chunkCommit', () => {
  it('formats and redacts a commit', () => {
    const commit: GitCommit = {
      repo: 'Lighthouse',
      hash: 'a'.repeat(40),
      authorDate: '2026-09-02T23:10:00-04:00',
      subject: 'fix: webhook race',
      body: `rotated ${fakeKey}`,
      filesChanged: 3,
      insertions: 40,
      deletions: 12,
    }
    const c = chunkCommit(commit)
    expect(c.content).toContain('fix: webhook race')
    expect(c.content).toContain('3 files, +40 -12')
    expect(c.content).not.toContain(fakeKey)
    expect(c.occurredAt).toBe(commit.authorDate)
  })
})

describe('chunkNote', () => {
  it('splits on headings, redacts, and stamps the note date', () => {
    const body = `# Session 12\n\nIntro line.\n\n## What shipped\n\nDeployed the site. Mail dev@example.com.\n\n## Problems\n\n` + 'Long text. '.repeat(300)
    const chunks = chunkNote({ project: 'Lighthouse', path: '/v/s12.md', date: '2026-09-03', title: 'Session 12', text: body })
    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks.every((c) => c.content.startsWith('NOTE Session 12'))).toBe(true)
    expect(chunks.some((c) => c.content.includes('## What shipped'))).toBe(true)
    expect(chunks.map((c) => c.content).join('')).not.toContain('dev@example.com')
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(2000)
    expect(chunks[0].occurredAt).toBe('2026-09-03')
    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i))
  })
})

const FAKE_USER = 'zz9fakeuser'

function commit(p: Partial<GitCommit>): GitCommit {
  return {
    repo: 'Lighthouse',
    hash: 'a'.repeat(40),
    authorDate: '2026-09-02T23:10:00-04:00',
    subject: 'fix: webhook race',
    body: '',
    filesChanged: 3,
    insertions: 40,
    deletions: 12,
    ...p,
  }
}

const PLACEHOLDER_FRAGMENT = /\[REDACTED:[a-z_]*$|^[a-z_]*\]|\[REDACTED(?!:[a-z_]+\])/

describe('scrubHome', () => {
  it('replaces /Users and /home user folders and the real home dir with ~', () => {
    expect(scrubHome(`cd /Users/${FAKE_USER}/Developer/x && ls /home/${FAKE_USER}/.ssh`)).toBe(
      'cd ~/Developer/x && ls ~/.ssh',
    )
    expect(scrubHome(`"${os.homedir()}/notes.md"`)).toBe('"~/notes.md"')
    expect(scrubHome(`projects/-Users-${FAKE_USER}-Developer-Lighthouse`)).not.toContain(FAKE_USER)
  })

  it('keeps the username out of session, commit and note chunks', () => {
    const p = `/Users/${FAKE_USER}/Developer/Lighthouse/app.ts`
    const chunks = [
      ...chunkSession([
        msg({ role: 'user', kind: 'prompt', text: `open ${p}` }),
        msg({ kind: 'tool_use', toolName: 'Read', text: `Read {"file_path":"${p}"}` }),
        msg({ text: `Edited /home/${FAKE_USER}/x and ${os.homedir()}/y` }),
      ]),
      chunkCommit(commit({ body: `moved ${p}` })),
      ...chunkNote({ project: 'L', path: '/v/n.md', date: '2026-09-03', title: `Notes ${p}`, text: `See ${p}` }),
    ]
    const all = chunks.map((c) => c.content).join('\n')
    expect(all).not.toContain(FAKE_USER)
    expect(all).not.toContain(os.homedir() + '/')
    expect(all).toContain('~/Developer/Lighthouse/app.ts')
  })
})

describe('redaction after cutting', () => {
  // A long low-entropy-diluted token is not a secret, but a cut ~40 chars in leaves a high-entropy prefix.
  const token = 'Ab3dEf7hIj9kLm1nOp5qRs2tUv4wXy6z' + 'a'.repeat(400)

  it('every session, commit and note chunk passes assertClean whatever the cut position', () => {
    const pads = Array.from({ length: 140 }, (_, i) => [860 + i, 1860 + i]).flat()
    for (const pad of pads) {
      const body = '-'.repeat(pad) + 'signature:' + token
      const chunks = [
        ...chunkSession([msg({ role: 'user', kind: 'prompt', text: 'go' }), msg({ text: body })]),
        chunkCommit(commit({ body })),
        ...chunkNote({ project: 'L', path: '/v/n.md', date: '2026-09-03', title: 'N', text: body }),
      ]
      for (const c of chunks) expect(() => assertClean(c.content)).not.toThrow()
    }
  })
})

describe('commit trailers', () => {
  it('strips sign-off and co-author style trailers, keeps the rest of the body', () => {
    const c = chunkCommit(
      commit({
        body: [
          'Explain the race.',
          '',
          'Signed-off-by: Jane Fakename <jane@example.com>',
          'co-authored-by: Bob Fakeperson <bob@example.com>',
          'Reviewed-by: Carol Fakeone',
          'Tested-by: Dan Fake',
        ].join('\n'),
      }),
    )
    expect(c.content).toContain('Explain the race.')
    for (const n of ['Jane', 'Bob', 'Carol', 'Dan', 'Signed-off-by', 'authored-by']) expect(c.content).not.toContain(n)
  })
})

describe('windowing', () => {
  it('defaults to windows of at most 1,000 chars', () => {
    const chunks = chunkSession([
      msg({ role: 'user', kind: 'prompt', text: 'go' }),
      ...Array.from({ length: 20 }, (_, i) => msg({ text: `step ${i} ` + 'word '.repeat(60) })),
    ])
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(1000)
    const note = chunkNote({ project: 'L', path: '/v/n.md', date: '2026-09-03', title: 'N', text: 'word '.repeat(1000) })
    for (const c of note) expect(c.content.length).toBeLessThanOrEqual(1000)
    expect(chunkCommit(commit({ body: 'word '.repeat(1000) })).content.length).toBeLessThanOrEqual(1000)
  })

  it('carries a short prompt header into every continuation window of a turn', () => {
    const prompt = 'Refactor the billing webhook so retries are idempotent ' + 'and explain why '.repeat(20)
    const chunks = chunkSession([
      msg({ role: 'user', kind: 'prompt', text: prompt }),
      ...Array.from({ length: 10 }, (_, i) => msg({ text: `step ${i} ` + 'word '.repeat(60) })),
      msg({ role: 'user', kind: 'prompt', text: 'next turn' }),
    ])
    const turn = chunks.slice(0, -1)
    expect(turn.length).toBeGreaterThan(2)
    for (const c of turn.slice(1)) {
      expect(c.content).toContain('USER: Refactor the billing webhook')
      expect(c.content.split('\n')[0].length).toBeLessThanOrEqual(170)
    }
    expect(chunks.at(-1)!.content).toBe('USER: next turn')
  })

  it('cuts at word boundaries and never inside a placeholder', () => {
    const words = Array.from({ length: 400 }, (_, i) => (i % 7 === 0 ? `${fakeKey}` : `w${i}`)).join(' ')
    const chunks = chunkSession([msg({ role: 'user', kind: 'prompt', text: 'go' }), msg({ text: words })])
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) {
      for (const tok of c.content.split(/\s+/)) {
        expect(tok).not.toMatch(PLACEHOLDER_FRAGMENT)
        if (/^w\d/.test(tok)) expect(words).toContain(` ${tok} `)
      }
    }
    for (let i = 1; i < 400; i++) if (i % 7) expect(chunks.some((c) => c.content.includes(` w${i}`) || c.content.includes(`\nw${i} `))).toBe(true)
  })

  it('does not leave a tiny trailing window', () => {
    for (let n = 1000; n < 1300; n += 7) {
      const chunks = chunkSession([msg({ role: 'user', kind: 'prompt', text: 'go' }), msg({ text: 'word '.repeat(n / 5) })])
      if (chunks.length > 1) {
        const body = chunks.at(-1)!.content.split('\n').slice(1).join('\n')
        expect(body.length).toBeGreaterThanOrEqual(200)
      }
    }
  })

  it('keeps invariants over random inputs', () => {
    let seed = 42
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]
    const piece = () =>
      pick([
        () => 'word',
        () => '\n',
        () => fakeKey,
        () => 'dev@example.com',
        () => 'x'.repeat(Math.floor(rnd() * 1200)),
        () => `/Users/${FAKE_USER}/a/b.ts`,
        () => 'signature:' + 'Ab3dEf7hIj9kLm1nOp5qRs2tUv4wXy6z' + 'a'.repeat(Math.floor(rnd() * 400)),
        () => '[REDACTED:api_key]',
      ])()
    for (let run = 0; run < 60; run++) {
      const maxChars = 300 + Math.floor(rnd() * 1700)
      const messages: TranscriptMessage[] = []
      const n = Math.floor(rnd() * 12)
      for (let i = 0; i < n; i++) {
        const text = Array.from({ length: Math.floor(rnd() * 40) }, piece).join(pick([' ', '', '\n']))
        messages.push(msg({ role: i === 0 || rnd() < 0.2 ? 'user' : 'assistant', kind: i === 0 || rnd() < 0.2 ? 'prompt' : pick(['text', 'tool_use'] as const), text }))
      }
      const chunks = chunkSession(messages, { maxChars })
      const note = chunkNote({ project: 'L', path: '/v', date: '2026-09-03', title: 'T', text: messages.map((m) => m.text).join('\n## H\n') }, maxChars)
      for (const set of [chunks, note]) {
        expect(set.map((c) => c.ordinal)).toEqual(set.map((_, i) => i))
        for (const c of set) {
          expect(c.content.length).toBeLessThanOrEqual(maxChars)
          expect(c.content.trim().length).toBeGreaterThan(0)
          expect(c.content).not.toContain(FAKE_USER)
          expect(() => assertClean(c.content)).not.toThrow()
          for (const tok of c.content.split(/\s+/)) expect(tok).not.toMatch(PLACEHOLDER_FRAGMENT)
        }
      }
    }
  })
})

describe('embedding window', () => {
  // The tokenizer arrives with the first ingest's model download, so a fresh clone skips this.
  it('keeps code-heavy chunks within the 512 tokens bge-small reads', async (ctx) => {
    const { AutoTokenizer, env } = await import('@huggingface/transformers')
    ctx.skip(!existsSync(path.join(env.cacheDir ?? '', 'Xenova/bge-small-en-v1.5/tokenizer.json')), 'model not downloaded yet: run an ingest first')
    env.allowRemoteModels = false
    const tok = await AutoTokenizer.from_pretrained('Xenova/bge-small-en-v1.5')
    const src = (f: string) => readFileSync(path.join(__dirname, f), 'utf8')
    const code = src('chunk.ts') + src('../ingest/transcripts.ts')
    const jsonl = src('../ingest/__fixtures__/session.jsonl')
    const chunks = [
      ...chunkSession(
        [
          msg({ role: 'user', kind: 'prompt', text: 'refactor /Users/zz/Developer/Lighthouse/src/lib/rag/chunk.ts' }),
          msg({ text: code }),
          ...code.split('\n\n').map((block) => msg({ kind: 'tool_use', toolName: 'Edit', text: `Edit ${JSON.stringify({ file_path: '/x/Developer/Lighthouse/src/a.ts', old_string: block })}` })),
          msg({ role: 'user', kind: 'tool_result', toolName: 'Bash', text: jsonl }),
        ],
        { includeToolResults: true, toolUseCap: 2000, toolResultCap: 8000 },
      ),
      ...chunkNote({ project: 'L', path: '/v', date: '2026-09-03', title: 'Code', text: code }),
      chunkCommit(commit({ body: code })),
    ]
    let max = 0
    for (const c of chunks) max = Math.max(max, tok.encode(c.content).length)
    expect(chunks.length).toBeGreaterThan(10)
    expect(max).toBeLessThanOrEqual(512)
  }, 30_000)
})

describe('chunkSession session title', () => {
  const longTurn = [
    msg({ role: 'user', kind: 'prompt', text: 'go' }),
    ...Array.from({ length: 12 }, (_, i) => msg({ text: `step ${i} ` + 'word '.repeat(40) })),
  ]

  it('prefixes every window with the session title', () => {
    const chunks = chunkSession(longTurn, { title: 'Fix the checkout webhook' })
    expect(chunks.length).toBeGreaterThan(2)
    for (const c of chunks) {
      expect(c.content.startsWith('SESSION: Fix the checkout webhook\n')).toBe(true)
      expect(c.content.length).toBeLessThanOrEqual(1000)
    }
  })

  it('redacts, scrubs and caps the title', () => {
    const [c] = chunkSession([msg({ role: 'user', kind: 'prompt', text: 'hi' })], {
      title: 'mail dev@example.com from /Users/zz9fakeuser/x ' + 'long '.repeat(40),
    })
    const first = c.content.split('\n')[0]
    expect(first).not.toContain('dev@example.com')
    expect(first).not.toContain('zz9fakeuser')
    expect(first.length).toBeLessThanOrEqual('SESSION: '.length + 82)
  })

  it('no title, no prefix (unchanged behaviour)', () => {
    const [c] = chunkSession([msg({ role: 'user', kind: 'prompt', text: 'hi' })])
    expect(c.content.startsWith('USER: hi')).toBe(true)
  })
})
