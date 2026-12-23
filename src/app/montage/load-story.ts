import { readCards } from "@/lib/rag/cards-file";
import type { Citation } from "@/lib/rag/card";
import { type StoredCard, type StoryCard, toStoryCards } from "@/components/montage/story";
import { containsPrivateTerm, redact } from "@/lib/redact";
import { EMPTY_NAME_MAP, type NameMap } from "@/lib/projects/catalog";
import { findLeaks, renameAliases, replaceNames, sameName } from "@/lib/share/names";
import { cleanProjectName, loadPrivateTerms } from "./load-stats";

const TIMEOUT_MS = 2000;

type Row = { kind?: unknown; title?: unknown; body?: unknown; citations?: unknown };

async function databaseCards(): Promise<Row[]> {
  const { createServiceClient } = await import("@/lib/supabase/server");
  const { data, error } = await createServiceClient()
    .from("cards")
    .select("kind, title, body, citations, created_at")
    .order("created_at", { ascending: false })
    .limit(100)
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  return error || !data ? [] : data;
}

/**
 * Newest AI-written card of each kind from data/cards.json, or from the local database's `cards` table
 * when that file was never written. Any problem (no file, DB down, unusable private-terms file) returns [] so the montage still works with stats alone.
 * Cards are redacted when written; any that still trip the redactor are dropped, not shown.
 */
export async function loadStoryCards(timeZone: string, names: NameMap = EMPTY_NAME_MAP): Promise<StoryCard[]> {
  try {
    loadPrivateTerms();
    const data: Row[] = readCards()?.reverse() ?? (await databaseCards());
    const cards: StoredCard[] = data
      .filter((r): r is Row & { kind: string; title: string; body: string } => typeof r.kind === "string" && typeof r.title === "string" && typeof r.body === "string")
      .filter((r) => redact(r.title).text === r.title && redact(r.body).text === r.body)
      .filter((r) => !containsPrivateTerm(r.title) && !containsPrivateTerm(r.body))
      .map((r) => ({
        kind: r.kind,
        title: r.title,
        body: r.body,
        citations: Array.isArray(r.citations) ? (r.citations as Citation[]) : [],
      }));
    const named = applyNameMap(cards, names).map((c) => ({
      ...c,
      citations: c.citations.map((x) => ({ ...x, project: x.project ? cleanProjectName(x.project) : x.project })),
    }));
    return toStoryCards(named, timeZone);
  } catch {
    return [];
  }
}

/**
 * Stored cards were written with the project names of their day. Drops any card that mentions a
 * hidden project in any spelling, then writes old spellings as the project's chosen name.
 * In the title and body an old spelling is only swapped when the card cites that project or it is
 * the same name respelled: a merged folder called "copy" must not rewrite the word "copy".
 */
export function applyNameMap(cards: StoredCard[], names: NameMap): StoredCard[] {
  const all = renameAliases(names.renames);
  return cards
    .filter((c) => findLeaks([c.title, c.body, ...c.citations.map((x) => x.project ?? "")], names.hidden).length === 0)
    .map((c) => {
      const cited = c.citations.map((x) => x.project ?? "");
      const inText = all.filter((a) => sameName(a.project, a.nickname) || cited.some((p) => sameName(p, a.project)));
      return {
        ...c,
        title: replaceNames(c.title, inText),
        body: replaceNames(c.body, inText),
        // A citation's project is a whole name, so it is matched whole.
        citations: c.citations.map((x) => ({ ...x, project: all.find((a) => sameName(a.project, x.project))?.nickname ?? x.project })),
      };
    });
}
