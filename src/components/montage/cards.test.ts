import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Stats } from "@/lib/stats";
import { sampleStats, sampleStoryCards } from "@/app/montage/sample-stats";
import { buildCards, periodLabel, spanWord, yearLabel } from "./cards";
import { paletteFor } from "./palette";
import { toStoryCards, type StoryCard } from "./story";

function stats(over: Partial<Stats> = {}): Stats {
  return { ...structuredClone(sampleStats), ...over };
}

function story(kind: string, source: string | null = null): StoryCard {
  return { kind, title: `${kind} title`, body: `${kind} body`, source };
}

const ids = (s: Stats, st: StoryCard[] = []) => buildCards(s, st).map((c) => c.id);
const html = (s: Stats, st: StoryCard[] = []) =>
  buildCards(s, st)
    .map((c) => renderToStaticMarkup(c.body))
    .join("\n");

const FULL = ["intro", "totals", "projects", "busiest-day", "latest-night", "longest-session", "tools", "streak", "outro"];

describe("buildCards: order", () => {
  it("puts every stats card in story order", () => {
    expect(ids(stats())).toEqual(FULL);
  });

  it("leaves out cards with no data but keeps intro, totals and outro", () => {
    const empty = stats({
      projects: [],
      busiestDay: null,
      latestNight: null,
      longestSession: null,
      topTools: [],
      longestStreak: null,
    });
    expect(ids(empty)).toEqual(["intro", "totals", "outro"]);
  });

  it("places known story kinds after their numbers card", () => {
    expect(ids(stats(), [story("hardest_bug"), story("biggest_launch")])).toEqual([
      "intro",
      "totals",
      "projects",
      "story-biggest_launch",
      "busiest-day",
      "latest-night",
      "longest-session",
      "story-hardest_bug",
      "tools",
      "streak",
      "outro",
    ]);
  });

  it("places unknown kinds just before the outro, in input order", () => {
    expect(ids(stats(), [story("busiest_week"), story("first_commit")]).slice(-3)).toEqual([
      "story-busiest_week",
      "story-first_commit",
      "outro",
    ]);
  });

  it("falls back to before the outro when the anchor card is missing", () => {
    const s = stats({ projects: [], longestSession: null });
    expect(ids(s, [story("biggest_launch"), story("hardest_bug")]).slice(-3)).toEqual([
      "story-biggest_launch",
      "story-hardest_bug",
      "outro",
    ]);
  });

  it("gives every card a unique id", () => {
    const all = ids(stats(), [story("hardest_bug"), story("biggest_launch"), story("x")]);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("buildCards: story cards", () => {
  it("uses the kind's headline, or a generic one for unknown kinds", () => {
    const cards = buildCards(stats(), [story("hardest_bug"), story("busiest_week")]);
    expect(cards.find((c) => c.id === "story-hardest_bug")?.title).toBe("The bug that fought back");
    expect(cards.find((c) => c.id === "story-busiest_week")?.title).toBe("From your year");
  });

  it("shows the source line only when there is one", () => {
    const withSource = html(stats(), [story("hardest_bug", "From 2 sessions in Copperline, Sep")]);
    expect(withSource).toContain("From 2 sessions in Copperline, Sep");
    expect(html(stats(), [story("hardest_bug")])).not.toContain("story-source");
  });

  it("has no AI-written label on story cards", () => {
    expect(html(stats(), [story("hardest_bug")])).not.toContain("AI-written");
  });

  it("gives every card a palette from paletteFor", () => {
    for (const c of buildCards(stats(), [story("hardest_bug"), story("busiest_week")])) {
      expect(c.palette, c.id).toBe(paletteFor(c.id));
    }
  });

  it("puts long names through FitText", () => {
    const s = stats();
    s.projects = [{ ...s.projects[0], project: "CopperlineWithAVeryLongName" }, ...s.projects.slice(1)];
    const card = buildCards(s).find((c) => c.id === "projects")!;
    expect(renderToStaticMarkup(card.body)).toMatch(/<span class="fit">CopperlineWithAVeryLongName<\/span>/);
  });
});

describe("buildCards: palettes", () => {
  it("alternates the fallback palette for unknown story kinds placed side by side", () => {
    const cards = buildCards(stats(), [story("busiest_week"), story("quietest_month")]);
    const at = cards.findIndex((c) => c.id === "story-busiest_week");
    expect(cards[at + 1].id).toBe("story-quietest_month");
    expect(cards[at].palette).not.toBe(cards[at + 1].palette);
  });

  it("keeps every known card's own palette", () => {
    for (const c of buildCards(stats(), [story("hardest_bug"), story("biggest_launch")])) {
      expect(c.palette, c.id).toBe(paletteFor(c.id));
    }
  });
});

describe("buildCards: bars", () => {
  const widths = (id: string) =>
    [...renderToStaticMarkup(buildCards(stats()).find((c) => c.id === id)!.body).matchAll(/width:([\d.]+)%/g)].map((m) =>
      Number(m[1]),
    );

  it("sizes project bars by commits, the number shown beside them", () => {
    const top = sampleStats.projects.slice(0, 5);
    const max = Math.max(...top.map((p) => p.commits));
    const w = widths("projects");
    expect(w).toHaveLength(5);
    w.forEach((x, i) => expect(x).toBeCloseTo((top[i].commits / max) * 100, 5));
  });

  it("sizes project bars by sessions when no project has commits", () => {
    const s = stats();
    s.projects = s.projects.map((p) => ({ ...p, commits: 0 }));
    const top = s.projects.slice(0, 5);
    const max = Math.max(...top.map((p) => p.sessions));
    const w = [...renderToStaticMarkup(buildCards(s).find((c) => c.id === "projects")!.body).matchAll(/width:([\d.]+)%/g)].map((m) => Number(m[1]));
    w.forEach((x, i) => expect(x).toBeCloseTo((top[i].sessions / max) * 100, 5));
  });

  it("sizes tool bars by calls, the number shown beside them", () => {
    const tools = sampleStats.topTools.slice(0, 6);
    const w = widths("tools");
    w.forEach((x, i) => expect(x).toBeCloseTo((tools[i + 1].count / tools[1].count) * 100, 5));
  });
});

describe("buildCards: a session history shorter than the commit history", () => {
  const partial = (): Stats => ({ ...stats(), range: { start: "2026-01-05", end: "2026-11-19" }, sessionsSince: "2026-10-06" });
  const body = (s: Stats, id: string) => renderToStaticMarkup(buildCards(s).find((c) => c.id === id)!.body);

  it("leaves the session count off the intro and the top project, keeping commits", () => {
    const s = partial();
    expect(body(s, "intro")).not.toMatch(/\bsessions?\b/);
    expect(body(s, "intro")).toContain("commits");
    expect(body(s, "projects")).not.toMatch(/\bsessions?\b/);
  });

  it("swaps the tally's session and prompt rows for the project count", () => {
    const s = partial();
    expect(body(s, "totals")).not.toMatch(/Sessions|Prompts typed/);
    expect(body(s, "totals")).toMatch(/Projects[\s\S]*Commits[\s\S]*Days at it/);
    expect(body({ ...s, sessionsSince: "2026-01-06" }, "totals")).toMatch(/Sessions[\s\S]*Prompts typed[\s\S]*Commits/);
    expect(body({ ...s, sessionsSince: "2026-01-06" }, "totals")).not.toContain("Projects");
  });

  it("shows sessions as usual when the two histories start together", () => {
    const s = { ...partial(), sessionsSince: "2026-01-06" };
    expect(body(s, "intro")).toMatch(/\bsessions\b/);
    expect(body(s, "projects")).toMatch(/\bsessions\b/);
  });
});

describe("buildCards: privacy", () => {
  it("never renders the longest session's id", () => {
    const s = stats();
    s.longestSession = { ...s.longestSession!, sessionId: "2f1c9a7e-0b4d-4e8f-9a61-3c5d7e9f1a2b" };
    expect(html(s)).not.toContain("2f1c9a7e");
  });

  it("renders only the top five projects", () => {
    const out = html(stats());
    for (const p of sampleStats.projects.slice(0, 5)) expect(out).toContain(p.project);
    for (const p of sampleStats.projects.slice(5)) expect(out).not.toContain(p.project);
  });
});

describe("buildCards: content", () => {
  it("formats the sample numbers", () => {
    const out = html(stats());
    expect(out).toContain("9 projects.");
    expect(out).toContain("612 sessions and 1,437 commits");
    expect(out).toContain("Friday");
    expect(out).toContain("Sep 18");
    expect(out).toContain("A commit to Copperline");
    expect(out).toContain("computer (MCP)");
    expect(out).toContain("Sep 12 to Oct 4");
  });

  it("shows the longest session's start in the stats time zone", () => {
    expect(html(stats())).toContain("started Monday, Sep 7 at 9:14 pm");
  });

  it("drops the hours when a session is under an hour", () => {
    const s = stats();
    s.longestSession = { ...s.longestSession!, activeMs: 45 * 60_000 };
    const card = buildCards(s).find((c) => c.id === "longest-session")!;
    const out = renderToStaticMarkup(card.body);
    expect(out).toContain('<span class="fit">45 min</span>');
    expect(out).not.toContain("hr");
  });

  it.each([
    [59.7, "1 hr"],
    [75, "1 hr"],
    [89, "1 hr"],
    [6 * 60 + 12, "6 hrs"],
  ])("headlines a %s-minute session as %s", (minutes, headline) => {
    const s = stats();
    s.longestSession = { ...s.longestSession!, activeMs: minutes * 60_000 };
    const card = buildCards(s).find((c) => c.id === "longest-session")!;
    expect(renderToStaticMarkup(card.body)).toContain(`<span class="fit">${headline}</span>`);
  });

  it("uses singular wording for one-day streaks and a one-session year", () => {
    const s = stats({ longestStreak: { days: 1, start: "2026-10-04", end: "2026-10-04" } });
    s.totals = { ...s.totals, sessions: 1, commits: 1, projects: 1, activeDays: 1 };
    const out = html(s);
    expect(out).toContain("1 session and 1 commit");
    expect(out).toContain(">day<");
    expect(out).toContain("Oct 4, without missing a day.");
    expect(out).not.toContain("Oct 4 to Oct 4");
  });
});

describe("buildCards: headings", () => {
  it("gives every card exactly one heading, an h2", () => {
    const cards = buildCards(stats(), toStoryCards(sampleStoryCards, sampleStats.timeZone));
    expect(cards.length).toBeGreaterThan(FULL.length);
    for (const c of cards) {
      const out = renderToStaticMarkup(c.body);
      expect(out.match(/<h[1-6][\s>]/g), c.id).toEqual(["<h2 "]);
    }
  });
});

describe("yearLabel", () => {
  it("uses the date range, with both years when it spans a new year", () => {
    expect(yearLabel(stats())).toBe("2026");
    expect(yearLabel(stats({ range: { start: "2025-11-03", end: "2026-02-01" } }))).toBe("2025–26");
  });

  it("without a range, prefers the streak end, then the busiest day, then the latest night", () => {
    expect(yearLabel(stats({ range: null }))).toBe("2026");
    expect(yearLabel(stats({ range: null, longestStreak: null, busiestDay: { ...sampleStats.busiestDay!, date: "2025-06-01" } }))).toBe(
      "2025",
    );
    expect(
      yearLabel(stats({ range: null, longestStreak: null, busiestDay: null, latestNight: { ...sampleStats.latestNight!, date: "2024-01-01" } })),
    ).toBe("2024");
  });

  it("is null with no dated records", () => {
    expect(yearLabel(stats({ range: null, longestStreak: null, busiestDay: null, latestNight: null }))).toBeNull();
  });
});

describe("periodLabel", () => {
  it("names the days the montage covers", () => {
    expect(periodLabel(stats())).toBe("Jan 5 – Oct 21, 2026");
    expect(periodLabel(stats({ range: { start: "2025-11-03", end: "2026-02-01" } }))).toBe("Nov 3, 2025 – Feb 1, 2026");
    expect(periodLabel(stats({ range: { start: "2026-10-23", end: "2026-10-23" } }))).toBe("Oct 23, 2026");
  });

  it("falls back to the year for stats written before ranges existed", () => {
    expect(periodLabel(stats({ range: undefined }))).toBe("2026");
  });

  it("heads the first card", () => {
    expect(JSON.stringify(buildCards(stats(), [])[0].body)).toContain("Cahoots · Jan 5 – Oct 21, 2026");
  });
});

describe("spanWord", () => {
  it("calls 45 days or fewer a month, anything longer or undated a year", () => {
    expect(spanWord(stats({ range: { start: "2026-10-24", end: "2026-11-23" } }))).toBe("month");
    expect(spanWord(stats({ range: { start: "2026-10-01", end: "2026-11-15" } }))).toBe("month");
    expect(spanWord(stats({ range: { start: "2026-10-01", end: "2026-11-16" } }))).toBe("year");
    expect(spanWord(stats())).toBe("year");
    expect(spanWord(stats({ range: null }))).toBe("year");
  });

  it("titles the intro and outro by the span", () => {
    const month = buildCards(stats({ range: { start: "2026-10-24", end: "2026-11-23" } }), []);
    expect(month[0].title).toBe("Your month in builds");
    expect(month.at(-1)!.title).toBe("That's the month");
    const out = month.map((c) => renderToStaticMarkup(c.body)).join("\n");
    expect(out).toContain("Your month in builds");
    expect(out).toContain("That’s the month.");
    expect(out).not.toMatch(/year in builds|the year/);
    expect(buildCards(stats(), [])[0].title).toBe("Your year in builds");
  });
});

describe("buildCards: a year with no commits", () => {
  const noGit = () => {
    const s = stats();
    s.totals.commits = 0;
    s.projects = s.projects.map((p) => ({ ...p, commits: 0 }));
    if (s.busiestDay) s.busiestDay.commits = 0;
    if (s.latestNight) s.latestNight.source = "transcript";
    return s;
  };

  it("keeps every card but never mentions commits", () => {
    expect(ids(noGit())).toEqual(FULL);
    expect(html(noGit())).not.toMatch(/commit/i);
  });

  it("still counts commits when there are some", () => {
    expect(html(stats())).toMatch(/Commits/);
    expect(html(stats())).toMatch(/\d commits/);
  });
});
