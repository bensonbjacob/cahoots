/**
 * Plain (non-AI) stats for local Claude Code history and the git repos it ran in.
 * Output is aggregates and project names only; message text is dropped as soon as it is read.
 *
 *   pnpm tsx scripts/stats.ts [--write] [--project Name] [--since 2026-01-01] [--tz Europe/Berlin] [--include-automated] [--include-subagents]
 *
 * --tz defaults to the computer's time zone.
 * Prints stats JSON to stdout, or with --write saves data/stats.json and data/catalog.json
 * (`pnpm stats`). Projects are detected from each session's folder and the edits in
 * data/projects.json are applied; see src/lib/stats/build.ts.
 */
import { parseArgs } from 'node:util'
import { saveCatalog, writeJson } from '../src/lib/projects/files'
import { buildStats } from '../src/lib/stats/build'

const { values } = parseArgs({
  options: {
    write: { type: 'boolean', default: false },
    project: { type: 'string' },
    since: { type: 'string' },
    tz: { type: 'string' },
    'include-automated': { type: 'boolean', default: false },
    'include-subagents': { type: 'boolean', default: false },
  },
})

async function main() {
  const { stats, catalog, unreadable, gitFailed } = await buildStats({
    project: values.project,
    since: values.since,
    tz: values.tz,
    includeAutomated: values['include-automated'],
    includeSubagents: values['include-subagents'],
  })
  if (unreadable > 0) console.error(`Skipped ${unreadable} transcript(s) that could not be read.`)
  if (gitFailed.length > 0) console.error(`git log failed for ${gitFailed.length} repo(s), so their commits are missing: ${gitFailed.join(', ')}`)
  if (!values.write) {
    console.log(JSON.stringify(stats, null, 2))
    return
  }
  await writeJson('data/stats.json', stats)
  await saveCatalog(catalog)
  console.error(`Wrote data/stats.json (${stats.projects.length} projects) and data/catalog.json (${catalog.length} folders).`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
