// RAG query: retrieve cited excerpts for a card and, if an Anthropic key is found (env or ~/.claude-secrets), write the card.
// Usage: pnpm tsx scripts/ask.mts --card hardest_bug [--project my-app] [--since YYYY-MM-DD [--until YYYY-MM-DD]] [--model haiku|sonnet|opus] [--tz Europe/Berlin] [--show-excerpts]
//        pnpm tsx scripts/ask.mts --query "what was the hardest bug?" [--project X]
// Excerpts are redacted, but they are still your work: --show-excerpts prints them locally only.
// --since/--until (until inclusive) only retrieve excerpts dated in that range, read like ingest's; chunks without a date are left out.
// --tz sets the zone for the late-night card's hours (default: the computer's zone).
// Refuses to run without data/private-terms.txt unless --allow-no-private-terms is passed.
// --vector opts out of the default hybrid + rerank retrieval. The flow lives in src/lib/rag/ask-flow.ts; this script's body in ask-cli.ts.
import { askCli } from '@/lib/rag/ask-cli'

process.exit(await askCli(process.argv))
