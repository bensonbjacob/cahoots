# Homebrew tap for Cahoots

[Cahoots](https://github.com/bensonbjacob/cahoots) is a year-in-review for people who build with Claude Code. It turns your sessions and git history into cards you can share.

```bash
brew install bensonbjacob/cahoots/cahoots
cahoots sample    # look around with invented data
cahoots           # make your own cards
```

It opens in your browser and walks you through setup. The five story cards need your own Anthropic API key; the number cards need nothing. Homebrew installs Node for you, and you need git. What is read, what is sent and what it costs is in the [README](https://github.com/bensonbjacob/cahoots#readme).

To update: `brew update && brew upgrade cahoots`. Questions and problems: [Cahoots issues](https://github.com/bensonbjacob/cahoots/issues).

To remove: `brew uninstall cahoots`, and `rm -r ~/.cahoots` for your cards and settings.
