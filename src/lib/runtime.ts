// Where the program's own files are. From a clone, everything sits in the working directory. The
// installed command (npm, Homebrew) runs with ~/.cahoots as the working directory, for the user's
// data, and points CAHOOTS_APP_DIR at the package, which holds prebuilt scripts instead of tsx.
import path from 'node:path'

type Env = Record<string, string | undefined>

/** Node arguments that run one of scripts/, such as `stats.ts`. */
export function scriptArgs(file: string, args: readonly string[], env: Env = process.env): string[] {
  const app = env.CAHOOTS_APP_DIR
  if (!app) return ['--import', 'tsx', `scripts/${file}`, ...args]
  return [path.join(/*turbopackIgnore: true*/ app, 'scripts', file.replace(/\.m?ts$/, '.mjs')), ...args]
}

/** How to start the Supabase CLI. Only a clone has it. */
export function supabaseCommand(cwd: string): { cmd: string; args: string[] } {
  return { cmd: path.join(/*turbopackIgnore: true*/ cwd, 'node_modules', '.bin', 'supabase'), args: [] }
}

const COMMANDS = {
  stats: ['pnpm stats', 'cahoots stats'],
  cards: ['pnpm cards', 'cahoots cards'],
} as const

/** The command to show someone, as they would type it for the way they run Cahoots. */
export function userCommand(name: keyof typeof COMMANDS, env: Env = process.env): string {
  return COMMANDS[name][env.CAHOOTS_APP_DIR ? 1 : 0]
}
