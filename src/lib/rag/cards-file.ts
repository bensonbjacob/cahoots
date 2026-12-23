// The finished story cards, in data/cards.json. Kept apart from direct.ts: the web server reads this file,
// and must never import the ingest code (it reaches the on-device model library, which can't be packaged).
import fs from 'node:fs'
import path from 'node:path'
import type { CardRow } from './ask-flow'

export const cardsFile = (root = process.cwd()) => path.join(root, 'data', 'cards.json')

export type SavedCard = CardRow & { created_at: string }

/** Cards written before, oldest first; null when none were ever saved here. */
export function readCards(file = cardsFile()): SavedCard[] | null {
  let text: string
  try {
    text = fs.readFileSync(/*turbopackIgnore: true*/ file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
  const v: unknown = JSON.parse(text)
  if (!Array.isArray(v)) throw new Error('data/cards.json is not a list')
  return v as SavedCard[]
}

/** Adds one card, written whole to a temporary file first so a crash can't leave half a file. */
export function saveCard(row: CardRow, file = cardsFile(), now = new Date()): void {
  const cards = [...(readCards(file) ?? []), { ...row, created_at: now.toISOString() }]
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(cards, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}
