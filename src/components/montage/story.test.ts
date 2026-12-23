import { describe, expect, it } from "vitest";
import { CARD_SPECS, type Citation } from "@/lib/rag/card";
import { citationLine, STORY_KINDS, toStoryCards, type StoredCard } from "./story";

const TZ = "America/New_York";
let seq = 0;

function cite(over: Partial<Citation> = {}): Citation {
  seq++;
  return {
    chunkId: `chunk-${seq}`,
    sourceKind: "session",
    externalId: `ext-${seq}`,
    project: "Copperline",
    occurredAt: "2026-09-15T17:00:00Z",
    ...over,
  };
}

function card(kind: string, title: string, citations: Citation[] = []): StoredCard {
  return { kind, title, body: `${title} body`, citations };
}

const HASH = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const SHA = "557a354e1f0c2b7d8a9e6f3c4b5a6d7e8f901234";

describe("citationLine: privacy", () => {
  const adversarial: Citation[] = [
    cite({ externalId: "/Users/someone/.claude/projects/-Users-someone-Secret/4b1e.jsonl", chunkId: HASH }),
    cite({ sourceKind: "commit", externalId: `/Users/someone/Developer/Secret@${SHA}`, chunkId: SHA }),
    cite({ sourceKind: "note", externalId: "/Users/someone/Notebook/Session Notes/2026-09-15.md", chunkId: "c-1" }),
  ];

  it("never includes external ids, chunk ids, hashes or paths", () => {
    const line = citationLine(adversarial, TZ)!;
    expect(line).toBe("From 1 session, 1 commit and 1 note in Copperline, Sep");
    for (const leak of ["/Users", "someone", ".jsonl", ".md", "Secret", HASH, SHA, SHA.slice(0, 7), "c-1", "4b1e", "@"]) {
      expect(line).not.toContain(leak);
    }
  });

  it("toStoryCards drops citations entirely and keeps only the summary line", () => {
    const [out] = toStoryCards([card("hardest_bug", "Bug", adversarial)], TZ);
    expect(Object.keys(out).sort()).toEqual(["body", "kind", "source", "title"]);
    const json = JSON.stringify(out);
    for (const leak of ["/Users", "someone", HASH, SHA, "chunk", "externalId", "citations"]) {
      expect(json).not.toContain(leak);
    }
  });
});

describe("citationLine: counts", () => {
  it("returns null with no citations", () => {
    expect(citationLine([], TZ)).toBeNull();
  });

  it("returns null when no citation has a known source kind", () => {
    expect(citationLine([cite({ sourceKind: "email" as Citation["sourceKind"] })], TZ)).toBeNull();
  });

  it("ignores unknown source kinds among known ones", () => {
    expect(citationLine([cite(), cite({ sourceKind: "email" as Citation["sourceKind"] })], TZ)).toBe(
      "From 1 session in Copperline, Sep",
    );
  });

  it("counts sources, not excerpts", () => {
    const line = citationLine(
      [cite({ externalId: "a" }), cite({ externalId: "a" }), cite({ externalId: "b" }), cite({ sourceKind: "commit" })],
      TZ,
    );
    expect(line).toBe("From 2 sessions and 1 commit in Copperline, Sep");
  });

  it("falls back to the chunk id when the external id is empty", () => {
    const line = citationLine([cite({ externalId: "", chunkId: "x" }), cite({ externalId: "", chunkId: "y" })], TZ);
    expect(line).toBe("From 2 sessions in Copperline, Sep");
  });

  it("uses singular and plural nouns", () => {
    const line = citationLine(
      [
        cite({ sourceKind: "note" }),
        cite({ sourceKind: "commit" }),
        cite({ sourceKind: "commit" }),
        cite({ sourceKind: "session" }),
        cite({ sourceKind: "session" }),
        cite({ sourceKind: "session" }),
      ],
      TZ,
    );
    expect(line).toBe("From 3 sessions, 2 commits and 1 note in Copperline, Sep");
  });

  it("matches the documented example", () => {
    const line = citationLine(
      [
        cite({ project: "QuillWork", occurredAt: "2026-09-27T14:02:00Z" }),
        cite({ project: "QuillWork", occurredAt: "2026-10-03T21:40:00Z" }),
        cite({ project: "QuillWork", occurredAt: "2026-10-04T05:10:00Z" }),
        cite({ project: "QuillWork", sourceKind: "commit", occurredAt: "2026-10-04T07:47:00Z" }),
      ],
      TZ,
    );
    expect(line).toBe("From 3 sessions and 1 commit in QuillWork, Sep–Oct");
  });
});

describe("citationLine: projects", () => {
  it("names one or two projects", () => {
    expect(citationLine([cite({ project: "A" })], TZ)).toBe("From 1 session in A, Sep");
    expect(citationLine([cite({ project: "A" }), cite({ project: "B" }), cite({ project: "A" })], TZ)).toBe(
      "From 3 sessions in A and B, Sep",
    );
  });

  it("counts three or more projects instead of naming them", () => {
    const line = citationLine([cite({ project: "A" }), cite({ project: "B" }), cite({ project: "C" })], TZ);
    expect(line).toBe("From 3 sessions across 3 projects, Sep");
  });

  it("omits the project clause when no citation has one", () => {
    expect(citationLine([cite({ project: "" })], TZ)).toBe("From 1 session, Sep");
  });
});

describe("citationLine: months", () => {
  it("omits the month when no citation has a date", () => {
    expect(citationLine([cite({ occurredAt: null })], TZ)).toBe("From 1 session in Copperline");
  });

  it("ignores undated citations when picking the range", () => {
    expect(citationLine([cite({ occurredAt: null }), cite({ occurredAt: "2026-10-10T11:00:00Z" })], TZ)).toBe(
      "From 2 sessions in Copperline, Oct",
    );
  });

  it("orders the range regardless of input order", () => {
    const line = citationLine(
      [cite({ occurredAt: "2026-11-02T11:00:00Z" }), cite({ occurredAt: "2026-08-02T11:00:00Z" })],
      TZ,
    );
    expect(line).toBe("From 2 sessions in Copperline, Aug–Nov");
  });

  it("adds years when the range crosses a year boundary", () => {
    const line = citationLine(
      [cite({ occurredAt: "2026-01-10T11:00:00Z" }), cite({ occurredAt: "2025-12-20T12:00:00Z" })],
      TZ,
    );
    expect(line).toBe("From 2 sessions in Copperline, Dec 2025–Jan 2026");
  });

  it("uses the user's time zone to decide the month", () => {
    const utcOct = cite({ occurredAt: "2026-10-01T02:00:00Z" });
    expect(citationLine([utcOct], TZ)).toBe("From 1 session in Copperline, Sep");
    expect(citationLine([utcOct], "UTC")).toBe("From 1 session in Copperline, Oct");
  });

  it("puts New Year's Eve in the old year in a western zone", () => {
    const line = citationLine(
      [cite({ occurredAt: "2027-01-01T02:00:00Z" }), cite({ occurredAt: "2026-11-01T11:00:00Z" })],
      TZ,
    );
    expect(line).toBe("From 2 sessions in Copperline, Nov–Dec");
  });
});

describe("toStoryCards", () => {
  it("keeps the newest card of each kind (input is newest first)", () => {
    const out = toStoryCards(
      [card("hardest_bug", "Newest bug"), card("biggest_launch", "Launch"), card("hardest_bug", "Older bug")],
      TZ,
    );
    expect(out.map((c) => [c.kind, c.title])).toEqual([
      ["hardest_bug", "Newest bug"],
      ["biggest_launch", "Launch"],
    ]);
  });

  it("keeps unknown kinds", () => {
    const out = toStoryCards([card("busiest_week", "Week"), card("busiest_week", "Older week")], TZ);
    expect(out).toEqual([{ kind: "busiest_week", title: "Week", body: "Week body", source: null }]);
  });

  it("sets source from the citations", () => {
    const [out] = toStoryCards([card("hardest_bug", "Bug", [cite(), cite({ sourceKind: "commit" })])], TZ);
    expect(out.source).toBe("From 1 session and 1 commit in Copperline, Sep");
  });

  it("treats non-array citations as none", () => {
    const bad = { ...card("hardest_bug", "Bug"), citations: "oops" as unknown as Citation[] };
    expect(toStoryCards([bad], TZ)[0].source).toBeNull();
  });

  it("returns [] for no cards", () => {
    expect(toStoryCards([], TZ)).toEqual([]);
  });
});

describe("STORY_KINDS", () => {
  it("has a headline for each known kind", () => {
    expect(STORY_KINDS.hardest_bug).toBe("The bug that fought back");
    expect(STORY_KINDS.biggest_launch).toBe("The biggest launch");
  });

  it("covers every card kind the writer produces, so none falls back to the generic heading", () => {
    for (const spec of CARD_SPECS) expect(STORY_KINDS[spec.kind], spec.kind).toBeTruthy();
  });
});
