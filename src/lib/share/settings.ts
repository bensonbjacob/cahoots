import { z } from "zod";
import { codenamesFor } from "./codenames";
import { findLeaks, type Alias } from "./names";

export const SETTINGS_KEY = "cahoots.share.v1";

const Schema = z.object({
  /** Card ids left out of every export. */
  excluded: z.array(z.string()).default([]),
  /** Real project names to hide. */
  hidden: z.array(z.string()).default([]),
  /** Typed nicknames by real project name; blank means "use the codename". */
  nicknames: z.record(z.string(), z.string()).default({}),
});

export type ShareSettings = z.infer<typeof Schema>;

export const DEFAULT_SETTINGS: ShareSettings = { excluded: [], hidden: [], nicknames: {} };

const browserStorage = () => (typeof window === "undefined" ? undefined : window.localStorage);

/** Never throws: anything unreadable gives the defaults. */
export function loadSettings(storage: Pick<Storage, "getItem"> | undefined = browserStorage()): ShareSettings {
  try {
    const raw = storage?.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = Schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Best effort: private browsing or a full quota just means settings aren't remembered. */
export function saveSettings(s: ShareSettings, storage: Pick<Storage, "setItem"> | undefined = browserStorage()): void {
  try {
    storage?.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}

/** The nickname each hidden project will show, for projects still named on a card. */
export function aliasesFor(s: ShareSettings, projects: string[]): Alias[] {
  const codes = codenamesFor(projects);
  return s.hidden
    .filter((p) => projects.includes(p))
    .map((p) => ({ project: p, nickname: s.nicknames[p]?.trim() || codes.get(p)! }));
}

/** Nicknames that would mislead or leak, by project. Saving is blocked while any exist. */
export function nicknameProblems(s: ShareSettings, projects: string[]): Record<string, string> {
  const aliases = aliasesFor(s, projects);
  const problems: Record<string, string> = {};
  const seen = new Map<string, string>();
  for (const { project, nickname } of aliases) {
    const key = nickname.toLowerCase();
    if (seen.has(key)) problems[project] = `Same nickname as ${seen.get(key)}. Pick another.`;
    else if (projects.some((p) => p !== project && p.toLowerCase() === key)) problems[project] = "That's another project's real name.";
    else if (findLeaks([nickname], s.hidden).length > 0) problems[project] = "It contains a hidden project's real name.";
    seen.set(key, project);
  }
  return problems;
}

/**
 * After projects are renamed or merged, keep each Share choice on the project's new name: a
 * hidden old name hides the new one, and a nickname moves over unless the new name has its own.
 */
export function carryShareSettings(s: ShareSettings, renames: { from: string; to: string }[]): ShareSettings {
  const moves = renames.filter((r) => r.from !== r.to);
  if (moves.length === 0) return s;
  const from = new Set(moves.map((r) => r.from));
  const hidden = new Set(s.hidden.filter((h) => !from.has(h)));
  const nicknames = Object.fromEntries(Object.entries(s.nicknames).filter(([k]) => !from.has(k)));
  for (const { from: a, to: b } of moves) {
    if (s.hidden.includes(a)) hidden.add(b);
    const nick = s.nicknames[a];
    if (nick?.trim() && !nicknames[b]?.trim()) nicknames[b] = nick;
  }
  return { ...s, hidden: [...hidden], nicknames };
}
