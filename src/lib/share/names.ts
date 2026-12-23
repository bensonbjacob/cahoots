import type { Stats } from "@/lib/stats";
import { TOP_PROJECTS } from "@/components/montage/cards";
import { toolName } from "@/components/montage/format";
import type { StoryCard } from "@/components/montage/story";

/** A hidden project and what to show instead. */
export interface Alias {
  project: string;
  nickname: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "MapleHarbor", "Tide-Pools", "Web3" -> their words: split on punctuation, camelCase and letter-digit edges. */
const nameTokens = (name: string) =>
  name
    .split(/[^\p{L}\p{N}]+/u)
    .flatMap((w) => w.split(/(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u))
    .filter(Boolean);

/**
 * A name's pattern body: the exact name first (so "C++", "Sam's App" and "日本/語" are swapped
 * whole), then its words joined so "MapleHarbor" also matches "Maple Harbor",
 * "maple-harbor" and "MAPLE_HARBOR".
 */
const nameBody = (name: string) => {
  const exact = escape(name.normalize("NFC"));
  const tokens = nameTokens(name.normalize("NFC"));
  return tokens.length > 0 ? `${exact}|${tokens.map(escape).join("[\\s\\-_.]*")}` : exact;
};

/** Whole words only, any case: "Copperline" matches "copperline's" but not "Copperlines". */
const WORD_START = "(?<![\\p{L}\\p{N}_])";
const WORD_END = "(?![\\p{L}\\p{N}_])";
const namePattern = (name: string) => new RegExp(`${WORD_START}(?:${nameBody(name)})${WORD_END}`, "iu");

/**
 * Like the ingest's project matching (lower case, letters and digits only), but Unicode-aware so
 * "日本/語" and "Ñ&Ñ" fold to something: accents dropped, any script's letters and digits kept.
 */
const fold = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/**
 * True when some run of whole words in the text folds to the folded name, so a folder called
 * "lanternfish" is found in "Lantern Fish" and "LanternFish's", but not in "lanternfishs".
 */
function foldedIn(text: string, name: string): boolean {
  const key = fold(name);
  if (!key) return false;
  const words = text
    .normalize("NFC")
    .split(/[^\p{L}\p{N}]+/u)
    .map(fold)
    .filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    let run = "";
    for (let j = i; j < words.length && run.length < key.length; j++) {
      run += words[j];
      if (run === key) return true;
    }
  }
  return false;
}

/**
 * Replaces each alias's project name with its nickname in one pass. Longest names come first in
 * the alternation, so "Nightjar Billing" wins over "Nightjar", and a nickname is never itself
 * rewritten by another alias.
 */
export function replaceNames(text: string, aliases: Alias[]): string {
  const sorted = aliases
    .filter((a) => a.project.trim())
    .sort((a, b) => fold(b.project).length - fold(a.project).length || b.project.length - a.project.length);
  if (sorted.length === 0) return text;
  const pattern = new RegExp(`${WORD_START}(?:${sorted.map((a) => `(${nameBody(a.project)})`).join("|")})${WORD_END}`, "giu");
  return text.normalize("NFC").replace(pattern, (...groups: unknown[]) => {
    const i = groups.slice(1, sorted.length + 1).findIndex((g) => g !== undefined);
    return sorted[i].nickname;
  });
}

/** Copies of the montage data with hidden project names swapped, before any card is built. */
export function applyNicknames(stats: Stats, story: StoryCard[], aliases: Alias[]): { stats: Stats; story: StoryCard[] } {
  if (aliases.length === 0) return { stats, story };
  const r = (t: string) => replaceNames(t, aliases);
  return {
    stats: {
      ...stats,
      projects: stats.projects.map((p) => ({ ...p, project: r(p.project) })),
      latestNight: stats.latestNight && { ...stats.latestNight, project: r(stats.latestNight.project) },
      longestSession: stats.longestSession && { ...stats.longestSession, project: r(stats.longestSession.project) },
      // MCP tool names can carry a project's name; swapped in their shown form, where it is a word.
      topTools: stats.topTools.map((t) => ({ ...t, name: r(toolName(t.name)) })),
    },
    story: story.map((s) => ({ ...s, title: r(s.title), body: r(s.body), source: s.source === null ? null : r(s.source) })),
  };
}

/**
 * Hidden names still present in any text: the last check before a file is written. Also checks the
 * folded form, which may over-block ("Lantern Fish" for a hidden "lanternfish"); that is the safe side.
 */
export function findLeaks(texts: string[], hidden: string[]): string[] {
  return hidden.filter((name) => {
    if (!name.trim()) return false;
    const pattern = namePattern(name);
    return texts.some((t) => pattern.test(t.normalize("NFC")) || foldedIn(t, name));
  });
}

/**
 * The hidden names that belong to this data. Settings are shared across data sets (a real name
 * hidden earlier is still listed under ?sample=1), and a name with no row on the Share screen
 * must not block a save the user has no way to fix.
 */
export function hiddenInData(hidden: string[], stats: Stats, named: string[]): string[] {
  const inData = new Set([...stats.projects.map((p) => p.project), ...named]);
  if (stats.latestNight) inData.add(stats.latestNight.project);
  if (stats.longestSession) inData.add(stats.longestSession.project);
  return hidden.filter((h) => inData.has(h));
}

/** Every project named on some card: the rows of the Share screen's names list. */
export function namedProjects(stats: Stats, story: StoryCard[]): string[] {
  const out = new Set<string>(stats.projects.slice(0, TOP_PROJECTS).map((p) => p.project));
  if (stats.latestNight) out.add(stats.latestNight.project);
  if (stats.longestSession) out.add(stats.longestSession.project);
  const storyText = story.flatMap((s) => [s.title, s.body, s.source ?? ""]);
  for (const name of findLeaks(storyText, stats.projects.map((p) => p.project))) out.add(name);
  const order = new Map(stats.projects.map((p, i) => [p.project, i]));
  return [...out].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
}

/** Same project name up to case, spacing and punctuation: "Lantern Fish" is "lanternfish". */
export function sameName(a: string, b: string): boolean {
  const key = fold(a);
  return key !== "" && key === fold(b);
}

/** Every folder spelling of each hidden display name too, for the leak checks. */
export function withSpellings(hidden: string[], spellings: Record<string, string[]>): string[] {
  return [...new Set(hidden.flatMap((h) => [h, ...(spellings[h] ?? [])]))];
}

/** A rename map's renames as aliases, so old spellings are swapped for the chosen name. */
export function renameAliases(renames: { from: string; to: string }[]): Alias[] {
  return renames.map((r) => ({ project: r.from, nickname: r.to }));
}
