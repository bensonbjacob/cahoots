# Cahoots

![Five Cahoots cards made from sample data: your year in builds, top projects, the biggest launch, the bug that fought back, and a 23-day streak](docs/cards.png)

A year-in-review (or just the last 30 days) for people who build with Claude Code. Cahoots reads your Claude Code sessions, git history and project notes on your own computer and turns them into cards you can flip through and save as images, a GIF or a video.

- **Your numbers:** top projects, commits, busiest day, latest night, longest session, longest streak, most-used tools. Made entirely on your computer.
- **Your stories, written by Claude:** the biggest launch, the proudest moment, the bug that fought back, the change of plan, the after-midnight fix. Optional: these need your own Anthropic API key.

```bash
npx @cahoots/cli sample    # look around with invented data
npx @cahoots/cli           # make your own cards
```

You need [Node](https://nodejs.org) 20.9 or newer and git, on macOS or Linux (not Windows yet). It takes about 400 MB of disk space. To keep the `cahoots` command:

```bash
npm install -g @cahoots/cli
# or
brew install bensonbjacob/cahoots/cahoots
```

Cahoots is an independent project, not made or endorsed by Anthropic.

## Your first run

Cahoots opens in your browser and asks five things:

1. **Dates:** this year, the last 30 days, or everything.
2. **What to blank out:** your name, family, clients, employer, street. One per line. Do this before you share anything.
3. **Anthropic API key (optional):** only for the five story cards. [How to get one](https://platform.claude.com/docs/en/get-api-key). It is billed to your own Anthropic account, separately from a Claude subscription. Skip it and you still get every number card.
4. **Who writes the cards:** Opus writes the best stories, about 25 cents for all five. Sonnet costs about 10.
5. **Build:** a minute or so, and your cards are ready.

Then flip through with the arrow keys. **Save image** saves one card, **Share** saves the set as images, a GIF or a video and can hide a project's name, and **Projects** renames, merges or hides projects.

Leave the terminal window open while you use it, and press Ctrl+C there to stop. Next time, `cahoots` (or the same `npx` command) goes straight to your cards. To write new stories, run `cahoots cards`; to count again, `cahoots stats`.

## Keep your history

**Claude Code [deletes your sessions after 30 days by default](https://code.claude.com/docs/en/data-usage#data-retention).** Cahoots can only read what is still on your disk, so if you do nothing, next December's review will know about one month of your year. To keep them, add this to `~/.claude/settings.json`:

```json
{ "cleanupPeriodDays": 400 }
```

If the file already has settings, add the `cleanupPeriodDays` line to them. Commits come from `git log`, so they go back as far as each repo does.

## What leaves your computer

Your raw sessions never do. Keys, tokens, emails, phone numbers, street addresses and any names you list are blanked out as the files are read. If you add an Anthropic key, Claude gets up to 20 short, blanked-out excerpts for each of the five story cards, about two cents a card with Sonnet or five with Opus, which writes the best ones. Without a key, nothing from your history is sent anywhere. The Share screen can swap a project's name for a codename, and refuses to save a card that still shows a name you hid.

Your cards and settings are in `~/.cahoots`. The key is kept in the macOS Keychain, or in a private file elsewhere.

## Update it

```bash
npm install -g @cahoots/cli@latest         # installed with npm
brew update && brew upgrade cahoots        # installed with Homebrew
npx @cahoots/cli@latest                    # run without installing
```

## Remove it

```bash
npm uninstall -g @cahoots/cli                    # or: brew uninstall cahoots
rm -r ~/.cahoots                                 # your cards and settings
security delete-generic-password -s cahoots      # macOS, only if you saved a key
```

## Problems and questions

Open an issue: https://github.com/bensonbjacob/cahoots/issues. Say what you ran, what you saw, and what `cahoots --version` and `node --version` print. Please don't paste private session text.

## How it works

```
~/.claude/projects/*.jsonl ─┐
git log --numstat ──────────┼─► read ─► count ─────────────────────────────► number cards
project notes (optional) ───┘     └──► redact ─► pick excerpts ─► Claude ─► story cards + sources
```

- **Read** (`src/lib/ingest/`): streams each session line by line, keeps what you typed, what Claude answered and which tools ran, and drops hook output, skill bodies and automated sessions.
- **Count** (`src/lib/stats/`): plain functions, no AI.
- **Redact** (`src/lib/redact/`): ordered rules for API keys, JWTs, private keys, URL credentials, env-style secrets, emails, phone numbers, US street addresses and high-entropy blobs, plus your own list. Everything is checked again before it is sent.
- **Pick** (`src/lib/rag/direct.ts`): scores every excerpt by the phrases people use when that moment happens ("root cause", "went live"), rare phrases counting for more, at most two from one session.
- **Write** (`src/lib/rag/card.ts`): Claude gets the excerpts as data and returns a title, a body and the excerpts it used. Output that names a person, a link, a path or anything private is rejected.
- **Share** (`src/components/share/`, `src/lib/share/`): PNG, GIF and MP4 are all made in the browser.

## Run it from a clone

```bash
pnpm install
pnpm dev                   # open http://127.0.0.1:3000/setup
```

Or in the terminal:

```bash
mkdir -p data && cp src/lib/redact/private-terms.example.txt data/private-terms.txt
#   then replace the example names with your own: your name, family, clients, street
pnpm stats                 # number cards (seconds)
pnpm cards                 # the five story cards; add --since 2026-01-01 for one year
pnpm dev                   # open http://127.0.0.1:3000/montage
```

Projects are found from where your sessions ran (the git repo, else the nearest folder with a project file like `package.json` or `CLAUDE.md`). Rename, merge and hide them from the montage's Projects panel.

**Anthropic key:** create one in the [Claude Console](https://platform.claude.com/docs/en/get-api-key) and add it on the setup screen, export `CAHOOTS_ANTHROPIC_API_KEY=sk-ant-...`, or put that line in `~/.claude-secrets`. A plain `ANTHROPIC_API_KEY` in your environment isn't used, because inside Claude Code that can be Claude Code's own key. `--model haiku|sonnet|opus` picks the model (Sonnet by default).

**Private terms:** `pnpm cards` refuses to run without `data/private-terms.txt`. If there's nothing to add beyond the built-in rules, pass `--allow-no-private-terms`.

**Project notes (optional):** if you keep notes as `<folder>/<Project>/Session Notes/*.md`, list the folders in `data/projects.json` (`~/.cahoots/data/projects.json` if you installed Cahoots): `{ "projects": {}, "notesRoots": ["~/Notes"] }`.

## Under the hood, if you're curious

The repo also has a vector search pipeline (on-device embeddings, Postgres with pgvector, hybrid search, a local reranker) and a retrieval eval with results. The app doesn't use it. See [docs/vector-search.md](docs/vector-search.md).

## Tests

`pnpm test` runs the unit tests. With the app running, `pnpm audit:cards` checks every card's layout in Chromium and WebKit, and `pnpm check:export` checks the saved images, GIF and video (it needs ffmpeg).

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You may read, run and change Cahoots for personal, hobby, study or research use, and charities, schools and public bodies may use it too. Using it to make money, including at work for a for-profit company, is not allowed under this license.
