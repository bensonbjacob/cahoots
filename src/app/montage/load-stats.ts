import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { containsPrivateTerm, redact } from "@/lib/redact";
import { privateTermsLoaded, requirePrivateTerms } from "@/lib/redact/private-terms-file";
import { loadSettings } from "@/lib/setup/settings";
import type { Stats } from "@/lib/stats";

export const STATS_PATH = path.join("data", "stats.json");
export const PRIVATE_TERMS_PATH = path.join("data", "private-terms.txt");

export type LoadResult =
  | { ok: true; stats: Stats }
  | { ok: false; reason: "missing" | "invalid" | "private-terms"; detail?: string };

export async function loadStats(): Promise<LoadResult> {
  let raw: string;
  try {
    raw = await readFile(path.join(process.cwd(), STATS_PATH), "utf8");
  } catch {
    return { ok: false, reason: "missing" };
  }
  try {
    loadPrivateTerms();
  } catch {
    return { ok: false, reason: "private-terms" };
  }
  let parsed: Stats;
  try {
    parsed = JSON.parse(raw) as Stats;
  } catch {
    // Parser messages quote the file, and its project names haven't been scrubbed yet.
    return { ok: false, reason: "invalid", detail: "It isn't valid JSON." };
  }
  if (!parsed || typeof parsed.totals !== "object" || !parsed.totals || !Array.isArray(parsed.projects)) {
    return { ok: false, reason: "invalid", detail: "It doesn't look like stats output." };
  }
  return { ok: true, stats: pageSafe(parsed) };
}

/**
 * Make data/private-terms.txt the default for redact(). An unreadable or unusable file throws, so
 * callers fail closed. A missing file, or one that loads no terms, throws too, unless setup recorded
 * "I have nothing to add" (settings.noPrivateTerms), the user's deliberate choice to run without.
 */
export function loadPrivateTerms(): void {
  const skipped = loadSettings(path.join(process.cwd(), "data", "settings.json")).noPrivateTerms;
  const count = requirePrivateTerms(undefined, { allowMissing: true });
  if (skipped) return;
  if (count === 0 || !privateTermsLoaded()) throw new Error("no private terms loaded");
}

const ISO_DAY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const ISO_DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?: \d{2})?$/;
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const OBFUSCATED_EMAIL = /[([{]\s*at\s*[)\]}]/i;

function fold(s: string): string {
  return s.normalize("NFKC").toLowerCase();
}

function decoded(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Account names from every source we have, so one failed lookup doesn't let a name through. */
function personalNames(): string[] {
  const env = process.env;
  const names = [
    safe(() => os.userInfo().username),
    safe(() => path.basename(os.homedir())),
    env.USER,
    env.LOGNAME,
    env.USERNAME,
    env.HOME && path.basename(env.HOME),
  ];
  return [...new Set(names.filter((n): n is string => Boolean(n)).map(fold))];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function looksPersonal(name: string, personal: string[]): boolean {
  if (/[@/\\]/.test(name) || OBFUSCATED_EMAIL.test(name)) return true;
  // Digits count as separators, so `jdoe2026` matches but `jdoesite` doesn't.
  if (personal.some((p) => new RegExp(`(?<!\\p{L})${escapeRegExp(p)}(?!\\p{L})`, "u").test(name))) return true;
  // A date on its own is fine; a phone that merely contains a date-like run is not.
  for (const m of name.matchAll(PHONE)) if (!ISO_DATE.test(m[0])) return true;
  return redact(name).text !== name || containsPrivateTerm(name);
}

/**
 * Project names come from folder names. A session started in the home folder is named after the
 * account (often a person's name), so replace those, and anything that looks like an email, a phone
 * number, a path, a private term or other PII, or that contains the account name.
 */
export function cleanProjectName(name: string): string {
  const personal = personalNames();
  const variants = [...new Set([fold(name), fold(decoded(name))])];
  if (variants.some((v) => personal.includes(v))) return "Home folder";
  if (variants.some((v) => looksPersonal(v, personal)) || looksPersonal(name, personal)) return "Unnamed project";
  return name;
}

/** Tool names can embed MCP server names chosen by the user, so they get the same checks. */
export function cleanToolName(name: string): string {
  const personal = personalNames();
  const variants = [...new Set([name, fold(name), fold(decoded(name))])];
  if (variants.some((v) => personal.includes(v) || looksPersonal(v, personal))) return "Unnamed tool";
  return name;
}

function validTimeZone(tz: unknown): string {
  if (typeof tz !== "string" || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/.test(tz)) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const str = (x: unknown) => (typeof x === "string" ? x : "");

/** Rebuild the stats from known fields only, so nothing unexpected in the file reaches the browser. */
function pageSafe(s: Stats): Stats {
  const t = s.totals;
  const night = s.latestNight;
  const session = s.longestSession;
  return {
    timeZone: validTimeZone(s.timeZone),
    totals: {
      projects: n(t.projects),
      sessions: n(t.sessions),
      messages: n(t.messages),
      prompts: n(t.prompts),
      commits: n(t.commits),
      activeDays: n(t.activeDays),
      automatedSessions: n(t.automatedSessions),
    },
    projects: s.projects.map((p) => ({
      project: cleanProjectName(str(p.project)),
      sessions: n(p.sessions),
      prompts: n(p.prompts),
      messages: n(p.messages),
      commits: n(p.commits),
    })),
    busiestDay: s.busiestDay ? {
      date: str(s.busiestDay.date),
      messages: n(s.busiestDay.messages),
      commits: n(s.busiestDay.commits),
      total: n(s.busiestDay.total),
    } : null,
    latestNight: night ? {
      date: str(night.date),
      localTime: str(night.localTime),
      timestamp: str(night.timestamp),
      project: cleanProjectName(str(night.project)),
      source: night.source === "commit" ? "commit" : "transcript",
    } : null,
    longestSession: session ? {
      sessionId: "",
      project: cleanProjectName(str(session.project)),
      start: str(session.start),
      end: str(session.end),
      wallMs: n(session.wallMs),
      activeMs: n(session.activeMs),
    } : null,
    topTools: (Array.isArray(s.topTools) ? s.topTools : []).map((x) => ({
      name: cleanToolName(str(x.name)),
      count: n(x.count),
    })),
    longestStreak: s.longestStreak ? {
      days: n(s.longestStreak.days),
      start: str(s.longestStreak.start),
      end: str(s.longestStreak.end),
    } : null,
    range: s.range && ISO_DAY.test(str(s.range.start)) && ISO_DAY.test(str(s.range.end))
      ? { start: str(s.range.start), end: str(s.range.end) }
      : null,
    sessionsSince: ISO_DAY.test(str(s.sessionsSince)) ? str(s.sessionsSince) : null,
  };
}

function safe(fn: () => string): string {
  try {
    return fn();
  } catch {
    return "";
  }
}
