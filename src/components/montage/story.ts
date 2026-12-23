import type { Citation, WrittenCard } from "@/lib/rag/card";
import { zoned } from "./format";

/** What a stored AI card looks like when read back (the parts the montage uses). */
export type StoredCard = Pick<WrittenCard, "kind" | "title" | "body" | "citations">;

/** An AI-written card as sent to the browser: no IDs, hashes or paths, only a summary line. */
export interface StoryCard {
  kind: string;
  title: string;
  body: string;
  /** e.g. "From 3 sessions and 1 commit in QuillWork, Sep–Oct" */
  source: string | null;
}

/** Headline shown above each kind of story card. Unknown kinds get "From your year" (see cards.tsx). */
export const STORY_KINDS: Record<string, string> = {
  hardest_bug: "The bug that fought back",
  biggest_launch: "The biggest launch",
  late_night_fix: "The after-midnight fix",
  change_of_plan: "The change of plan",
  proudest_moment: "The proudest moment",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NOUNS: Record<Citation["sourceKind"], [string, string]> = {
  session: ["session", "sessions"],
  commit: ["commit", "commits"],
  note: ["note", "notes"],
};

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Summarise citations without exposing any identifiers. */
export function citationLine(citations: Citation[], timeZone: string): string | null {
  if (citations.length === 0) return null;

  const counts = new Map<Citation["sourceKind"], Set<string>>();
  for (const c of citations) {
    if (!NOUNS[c.sourceKind]) continue;
    if (!counts.has(c.sourceKind)) counts.set(c.sourceKind, new Set());
    // Several excerpts can come from one session or commit; count sources, not excerpts.
    counts.get(c.sourceKind)!.add(c.externalId || c.chunkId);
  }
  const parts = (["session", "commit", "note"] as const)
    .filter((k) => counts.has(k))
    .map((k) => {
      const n = counts.get(k)!.size;
      return `${n} ${NOUNS[k][n === 1 ? 0 : 1]}`;
    });
  if (parts.length === 0) return null;

  const projects = [...new Set(citations.map((c) => c.project).filter(Boolean))];
  const where =
    projects.length === 0 ? "" : projects.length <= 2 ? ` in ${list(projects)}` : ` across ${projects.length} projects`;

  const months = citations
    .map((c) => (c.occurredAt ? zoned(c.occurredAt, timeZone).date.slice(0, 7) : null))
    .filter((m): m is string => Boolean(m))
    .sort();
  let when = "";
  if (months.length > 0) {
    const label = (ym: string, withYear: boolean) => {
      const [y, m] = ym.split("-").map(Number);
      return withYear ? `${MONTHS[m - 1]} ${y}` : MONTHS[m - 1];
    };
    const first = months[0];
    const last = months[months.length - 1];
    const crossYear = first.slice(0, 4) !== last.slice(0, 4);
    when = first === last ? `, ${label(first, false)}` : `, ${label(first, crossYear)}–${label(last, crossYear)}`;
  }

  return `From ${list(parts)}${where}${when}`;
}

/** Newest card of each kind (input is newest first), ready for the browser. */
export function toStoryCards(cards: StoredCard[], timeZone: string): StoryCard[] {
  const seen = new Set<string>();
  const out: StoryCard[] = [];
  for (const c of cards) {
    if (seen.has(c.kind)) continue;
    seen.add(c.kind);
    out.push({
      kind: c.kind,
      title: c.title,
      body: c.body,
      source: citationLine(Array.isArray(c.citations) ? c.citations : [], timeZone),
    });
  }
  return out;
}
