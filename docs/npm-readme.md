# Cahoots

![Five Cahoots cards made from sample data](https://raw.githubusercontent.com/bensonbjacob/cahoots/main/docs/cards.png)

A year-in-review for people who build with Claude Code. It reads your Claude Code sessions, git history and project notes on your own computer and turns them into cards you can flip through and save as images, a GIF or a video.

- **Your numbers:** top projects, commits, busiest day, latest night, longest session, longest streak, most-used tools.
- **Your stories, written by Claude (optional):** the biggest launch, the proudest moment, the bug that fought back, the change of plan, the after-midnight fix.

```bash
npx @cahoots/cli sample     # look around with invented data
npx @cahoots/cli            # make your own
```

You need [Node](https://nodejs.org) 20.9 or newer and git, on macOS or Linux (not Windows yet). It takes about 400 MB of disk space. To keep the `cahoots` command:

```bash
npm install -g @cahoots/cli
# or
brew install bensonbjacob/cahoots/cahoots
```

## Your first run

Cahoots opens in your browser and asks five things:

1. **Dates:** this year, the last 30 days, or everything.
2. **What to blank out:** your name, family, clients, employer, street. One per line. Do this before you share anything.
3. **Anthropic API key (optional):** only for the five story cards. [How to get one](https://platform.claude.com/docs/en/get-api-key). It is billed to your own Anthropic account, separately from a Claude subscription. Skip it and you still get every number card.
4. **Who writes the cards:** Opus is already selected and writes the best stories, about 25 cents for all five. Sonnet costs about 10.
5. **Build:** a minute or so, and your cards are ready.

Then flip through with the arrow keys. **Save image** saves one card, **Share** saves the set as images, a GIF or a video and can hide a project's name, and **Projects** renames, merges or hides projects.

Leave the terminal window open while you use it, and press Ctrl+C there to stop. Next time, `cahoots` (or the same `npx` command) goes straight to your cards. To write new stories, run `cahoots cards`; to count again, `cahoots stats`.

## Keep your history

**Claude Code deletes your sessions after 30 days by default**, so if you do nothing, next December's review will know about one month of your year. To keep them, add this to `~/.claude/settings.json`:

```json
{ "cleanupPeriodDays": 400 }
```

If the file already has settings, add the `cleanupPeriodDays` line to them.

## What leaves your computer

Your raw sessions never do. Keys, emails, phone numbers, street addresses and any names you list are blanked out as the files are read. If you add your own Anthropic key, Claude gets short, blanked-out excerpts to write five story cards, about five cents each with Opus or two with Sonnet. Without a key you still get every number card, and nothing from your history is sent anywhere.

Your cards and settings are in `~/.cahoots`. `cahoots --help` lists every command.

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

## License

[PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0): free for personal and other noncommercial use. Source and details: https://github.com/bensonbjacob/cahoots

Cahoots is an independent project, not made or endorsed by Anthropic.
