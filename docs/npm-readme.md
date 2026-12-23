# Cahoots

![Five Cahoots cards made from sample data](https://raw.githubusercontent.com/bensonbjacob/cahoots/main/docs/cards.png)

A year-in-review for people who build with Claude Code. It reads your Claude Code sessions, git history and project notes on your own computer and turns them into cards you can flip through and save as images, a GIF or a video.

- **Your numbers:** top projects, commits, busiest day, latest night, longest session, longest streak, most-used tools.
- **Your stories, written by Claude (optional):** the biggest launch, the proudest moment, the bug that fought back, the change of plan, the after-midnight fix.

```bash
npx @cahoots/cli sample     # look around with invented data
npx @cahoots/cli            # make your own
```

It opens in your browser. You need Node 20.9 or newer and git, on macOS or Linux. To keep the `cahoots` command:

```bash
npm install -g @cahoots/cli
# or
brew install bensonbjacob/cahoots/cahoots
```

## Keep your history

**Claude Code deletes your sessions after 30 days by default**, so if you do nothing, next December's review will know about one month of your year. To keep them, add this to `~/.claude/settings.json`:

```json
{ "cleanupPeriodDays": 400 }
```

## What leaves your computer

Your raw sessions never do. Keys, emails, phone numbers, street addresses and any names you list are blanked out as the files are read. If you add your own Anthropic key, Claude gets short, blanked-out excerpts to write five story cards, about two cents each with Sonnet or five with Opus. Without a key you still get every number card, and nothing from your history is sent anywhere.

Your cards and settings are in `~/.cahoots`. `cahoots --help` lists every command.

## Remove it

```bash
npm uninstall -g @cahoots/cli                    # or: brew uninstall cahoots
rm -r ~/.cahoots                                 # your cards and settings
security delete-generic-password -s cahoots      # macOS, only if you saved a key
```

## License

[PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0): free for personal and other noncommercial use. Source and details: https://github.com/bensonbjacob/cahoots

Cahoots is an independent project, not made or endorsed by Anthropic.
