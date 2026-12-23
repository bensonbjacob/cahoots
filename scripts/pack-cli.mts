// Builds the @cahoots/cli npm package into dist-npm/: the prebuilt web app, the scripts bundled to
// plain JavaScript and the `cahoots` command. Homebrew installs the same package.
// Usage: pnpm pack:cli   (then `npm publish dist-npm --access public`, by hand)
// Refuses to finish if a path from this computer is left in any file.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build, type BuildOptions } from 'esbuild'

const root = process.cwd()
const out = path.join(root, 'dist-npm')
const at = (...p: string[]) => path.join(out, ...p)
const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const installed = (name: string) => JSON.parse(fs.readFileSync(path.join('node_modules', name, 'package.json'), 'utf8'))

// Needed while running. The browser-only libraries are already inside the built app.
const RUNTIME = ['@anthropic-ai/sdk', 'next', 'react', 'react-dom', 'zod']
// Copied into the built browser files, so their licenses travel with the package.
const IN_BROWSER_FILES = ['gifenc', 'mediabunny', 'modern-screenshot', 'next', 'react', 'react-dom', 'tailwindcss']
const FONTS = ['Fraunces', 'IBM Plex Mono', 'Instrument Sans']

fs.rmSync(out, { recursive: true, force: true })
fs.rmSync('.next', { recursive: true, force: true })
execFileSync('node_modules/.bin/next', ['build'], { stdio: 'inherit', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } })

const NOT_SHIPPED = new Set(['cache', 'diagnostics', 'trace', 'trace-build', 'turbopack', 'types', 'dev'])
fs.mkdirSync(out)
for (const entry of fs.readdirSync('.next')) if (!NOT_SHIPPED.has(entry)) fs.cpSync(path.join('.next', entry), at('.next', entry), { recursive: true })
if (fs.existsSync('public')) fs.cpSync('public', at('public'), { recursive: true })

const shared: BuildOptions = { bundle: true, packages: 'external', platform: 'node', target: 'node20.9', format: 'esm', outExtension: { '.js': '.mjs' }, logLevel: 'warning' }
await build({ ...shared, entryPoints: ['next.config.ts'], outdir: out })
await build({ ...shared, entryPoints: { cahoots: 'src/cli/main.ts' }, outdir: at('bin'), banner: { js: '#!/usr/bin/env node' } })
await build({ ...shared, entryPoints: ['scripts/stats.ts', 'scripts/cards.mts'], outdir: at('scripts'), splitting: true })
fs.chmodSync(at('bin', 'cahoots.mjs'), 0o755)

for (const f of ['LICENSE.md']) fs.copyFileSync(f, at(f))
fs.copyFileSync('docs/npm-readme.md', at('README.md'))

// Every library whose code is inside the build: the ones known to be in the browser files (they have no
// source maps) plus every package the server files' source maps name, wherever pnpm keeps it.
const bundled = new Map<string, string>(IN_BROWSER_FILES.map((name) => [name, fs.realpathSync(path.join('node_modules', name))]))
type SourceMap = { sources?: (string | null)[]; sections?: { map: SourceMap }[] }
const sourcesOf = (m: SourceMap): string[] => [...(m.sources ?? []).filter((x): x is string => !!x), ...(m.sections ?? []).flatMap((x) => sourcesOf(x.map))]
for (const f of fs.readdirSync(at('.next'), { recursive: true, encoding: 'utf8' })) {
  if (!f.endsWith('.map')) continue
  for (const src of sourcesOf(JSON.parse(fs.readFileSync(at('.next', f), 'utf8')) as SourceMap)) {
    const m = /node_modules\/(\.pnpm\/[^/]+\/node_modules\/((?:@[^/]+\/)?[^/]+))/.exec(decodeURIComponent(src))
    // A name with no package behind it is a library's own internal folder (supabase-js has one called "shared").
    const dir = m && path.join('node_modules', m[1])
    if (m && dir && !bundled.has(m[2]) && fs.existsSync(path.join(dir, 'package.json'))) bundled.set(m[2], dir)
  }
}
const notices = [...bundled].sort(([a], [b]) => a.localeCompare(b)).map(([name, dir]) => {
  const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version: string; license: string }
  const files = fs.readdirSync(dir).filter((f) => /^(licen[sc]e|notice|copying)/i.test(f)).map((f) => path.join(dir, f))
  // Packages that leave their license file out of npm: a copy from their repository.
  const copy = `packaging/licenses/${name.replaceAll('/', '-')}-LICENSE.txt`
  if (fs.existsSync(copy)) files.push(copy)
  if (!files.some((f) => !/^notice/i.test(path.basename(f)))) throw new Error(`No license file in ${name} (${p.license})`)
  const text = files.map((f) => fs.readFileSync(f, 'utf8').trim()).join('\n\n')
  return `## ${name} ${p.version} (${p.license})\n\nSource: https://www.npmjs.com/package/${name}/v/${p.version}\n\n${text}`
})
const fontNotices = FONTS.map((name) => `## ${name} (font, OFL-1.1)\n\n${fs.readFileSync(`packaging/licenses/${name.replaceAll(' ', '-')}-OFL.txt`, 'utf8').trim()}`)
fs.writeFileSync(
  at('THIRD_PARTY_NOTICES.md'),
  `# Third-party notices\n\nThe built app contains code and fonts from these projects, each under its own license.\n\n${[...notices, ...fontNotices].join('\n\n')}\n`,
)

const pkg = {
  name: '@cahoots/cli',
  version: manifest.version,
  description: 'A year-in-review for people who build with Claude Code. Turns your sessions and git history into cards you can share.',
  license: manifest.license,
  repository: manifest.repository,
  homepage: 'https://github.com/bensonbjacob/cahoots#readme',
  bugs: 'https://github.com/bensonbjacob/cahoots/issues',
  keywords: ['claude', 'claude-code', 'year-in-review', 'recap', 'git', 'stats', 'cli'],
  type: 'module',
  bin: { cahoots: 'bin/cahoots.mjs' },
  engines: manifest.engines,
  os: ['darwin', 'linux'],
  // Exact versions: the built app only matches the Next.js and React it was built with.
  dependencies: Object.fromEntries(RUNTIME.map((n) => [n, installed(n).version])),
}
fs.writeFileSync(at('package.json'), JSON.stringify(pkg, null, 2) + '\n')

// Next records the build folder in a few manifests; nothing reads it when serving.
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(d, e.name)
    // npm drops links, so the installed app would break. Next adds one when the server imports a native package.
    if (e.isSymbolicLink()) throw new Error(`npm can't ship a link: ${full}`)
    return e.isDirectory() ? walk(full) : [full]
  })
for (const f of walk(at('.next'))) {
  if (!/\.(json|js)$/.test(f)) continue
  const body = fs.readFileSync(f, 'utf8')
  if (body.includes(root)) fs.writeFileSync(f, body.replaceAll(root, '/cahoots'))
}
const leaks = walk(out).filter((f) => {
  const body = fs.readFileSync(f, 'latin1')
  return body.includes(root) || body.includes(os.homedir())
})
if (leaks.length > 0) {
  console.error(`A path from this computer is in:\n${leaks.join('\n')}`)
  process.exit(1)
}
console.log(`Built ${pkg.name}@${pkg.version} in dist-npm/`)
