import { describe, expect, it } from 'vitest'
import { scriptArgs, supabaseCommand, userCommand } from './runtime'

const installed = { CAHOOTS_APP_DIR: '/pkg' }

describe('from a clone', () => {
  it('runs scripts through tsx and the CLI from node_modules', () => {
    expect(scriptArgs('stats.ts', ['--write'], {})).toEqual(['--import', 'tsx', 'scripts/stats.ts', '--write'])
    expect(supabaseCommand('/repo')).toEqual({ cmd: '/repo/node_modules/.bin/supabase', args: [] })
    expect(userCommand('stats', {})).toBe('pnpm stats')
  })
})

describe('from the installed command', () => {
  it('runs the prebuilt scripts, whatever the working directory', () => {
    expect(scriptArgs('stats.ts', ['--write'], installed)).toEqual(['/pkg/scripts/stats.mjs', '--write'])
    expect(scriptArgs('cards.mts', [], installed)).toEqual(['/pkg/scripts/cards.mjs'])
    expect(userCommand('stats', installed)).toBe('cahoots stats')
  })
})
