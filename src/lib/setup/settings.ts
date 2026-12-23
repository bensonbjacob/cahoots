import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { CARD_MODELS, DEFAULT_CARD_MODEL, type CardModel } from '@/lib/rag/card'
import type { SetupSettings } from './contract'

const MODEL_IDS = Object.keys(CARD_MODELS) as [CardModel, ...CardModel[]]

export const SettingsSchema = z.object({
  model: z.enum(MODEL_IDS),
  range: z.enum(['year', 'month', 'all']),
  noPrivateTerms: z.boolean(),
})
export const PartialSettingsSchema = SettingsSchema.partial().strict()

export const DEFAULT_SETTINGS: SetupSettings = { model: DEFAULT_CARD_MODEL, range: 'year', noPrivateTerms: false }

const defaultFile = () => path.join(process.cwd(), 'data', 'settings.json')

export function loadSettings(file: string = defaultFile()): SetupSettings {
  try {
    const parsed = SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(file, 'utf8')) })
    return parsed.success ? parsed.data : { ...DEFAULT_SETTINGS }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** Merges onto what is saved; throws a ZodError for an invalid result. Written atomically. */
export function saveSettings(partial: Partial<SetupSettings>, file: string = defaultFile()): SetupSettings {
  const next = SettingsSchema.parse({ ...loadSettings(file), ...partial })
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n')
  renameSync(tmp, file)
  return next
}
