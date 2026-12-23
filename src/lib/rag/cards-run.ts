// `pnpm cards`: one ask run per card kind (`--card <kind>`), with the user's flags
// (--since/--until, --model, --tz, --project) forwarded to each. All run in one process.
import { CARD_KINDS } from '@/lib/setup/pipeline'
import { parseAskArgs } from './ask-flow'

/** ask argument lists, one per card. Throws on a bad flag before any card is written. */
export function cardRunArgs(flags: string[]): string[][] {
  if (flags.includes('--card') || flags.includes('--query')) throw new Error('pnpm cards writes every card; use scripts/ask.mts for one card or a query')
  parseAskArgs(flags) // checks dates, model and zone once instead of failing five times
  return CARD_KINDS.map((kind) => ['--card', kind, ...flags])
}

/**
 * Runs each card in turn. A card that throws (a privacy check, a network error) is reported and
 * the rest still run, as they did when every card had its own process. Returns 1 if any failed.
 */
export async function runCards(
  runs: string[][],
  ask: (args: string[]) => Promise<number>,
  onError: (kind: string, e: unknown) => void,
  onDone: (kind: string, ok: boolean) => void = () => {},
): Promise<number> {
  let failed = false
  for (const args of runs) {
    const kind = args[args.indexOf('--card') + 1]
    let ok = false
    try {
      ok = (await ask(args)) === 0
    } catch (e) {
      onError(kind, e)
    }
    if (!ok) failed = true
    onDone(kind, ok)
  }
  return failed ? 1 : 0
}
