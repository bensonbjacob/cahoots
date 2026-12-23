import { describe, expect, it } from "vitest";
import { sampleStats } from "@/app/montage/sample-stats";
import type { StoryCard } from "@/components/montage/story";
import { applyNicknames, findLeaks, namedProjects, replaceNames, sameName, withSpellings } from "./names";

const A = (project: string, nickname: string) => ({ project, nickname });

describe("replaceNames", () => {
  it("replaces whole words in any case and keeps possessives", () => {
    expect(replaceNames("Nightjar's launch; nightjar shipped. NIGHTJAR!", [A("Nightjar", "Project Mango")])).toBe(
      "Project Mango's launch; Project Mango shipped. Project Mango!",
    );
  });

  it("leaves a name inside a longer word alone", () => {
    expect(replaceNames("Copperlines and Copperline", [A("Copperline", "X")])).toBe("Copperlines and X");
  });

  it("replaces multi-word and common-word names as whole words", () => {
    expect(replaceNames("The Web Browser tab; a web browser bug", [A("Web Browser", "Project Kite")])).toBe(
      "The Project Kite tab; a Project Kite bug",
    );
    expect(replaceNames("Dashboard work on the dashboards", [A("Dashboard", "Project Owl")])).toBe("Project Owl work on the dashboards");
  });

  it("prefers the longer of two overlapping names and never re-replaces a nickname", () => {
    const aliases = [A("Nightjar", "Project Mango"), A("Nightjar Billing", "Project Nightjar")];
    expect(replaceNames("Nightjar Billing and Nightjar", aliases)).toBe("Project Nightjar and Project Mango");
  });

  it("matches a folder name however the text spaces or cases it", () => {
    const aliases = [A("MapleHarbor", "Project Mango"), A("Tide-Pools", "Project Kite"), A("QuillWork", "Project Owl")];
    expect(
      replaceNames("Maple Harbor shipped; Tide Pools too; MapleHarbor's build, maple-harbor and MAPLE HARBOR's", aliases),
    ).toBe("Project Mango shipped; Project Kite too; Project Mango's build, Project Mango and Project Mango's");
    expect(replaceNames("Quill Work, quill-work and Tide-Pools", aliases)).toBe("Project Owl, Project Owl and Project Kite");
  });

  it("keeps whole-word matching for split names", () => {
    expect(replaceNames("Maple Harbors and MapleHarbored", [A("MapleHarbor", "X")])).toBe("Maple Harbors and MapleHarbored");
  });

  it("handles an all-digit project name alongside another alias", () => {
    const aliases = [A("0", "Project Zero"), A("Copperline", "Project 0")];
    expect(replaceNames("0 and Copperline at 10", aliases)).toBe("Project Zero and Project 0 at 10");
  });

  it("returns the text unchanged with no aliases", () => {
    expect(replaceNames("Nightjar", [])).toBe("Nightjar");
  });
});

describe("applyNicknames", () => {
  const story: StoryCard[] = [
    { kind: "biggest_launch", title: "Copperline went live", body: "Copperline's checkout shipped.", source: "From 3 sessions in Copperline, Sep" },
    { kind: "hardest_bug", title: "A bug", body: "Nothing named.", source: null },
  ];

  it("swaps names in projects, latest night, longest session and every story field", () => {
    const name = sampleStats.projects[0].project;
    const { stats, story: out } = applyNicknames(
      {
        ...sampleStats,
        latestNight: sampleStats.latestNight && { ...sampleStats.latestNight, project: name },
        longestSession: sampleStats.longestSession && { ...sampleStats.longestSession, project: name },
      },
      story.map((s) => ({ ...s, title: s.title.replace("Copperline", name), body: s.body.replace("Copperline", name), source: s.source?.replace("Copperline", name) ?? null })),
      [A(name, "Project Mango")],
    );
    expect(stats.projects[0].project).toBe("Project Mango");
    expect(stats.latestNight?.project).toBe("Project Mango");
    expect(stats.longestSession?.project).toBe("Project Mango");
    expect(out[0].title).toBe("Project Mango went live");
    expect(out[0].body).toBe("Project Mango's checkout shipped.");
    expect(out[0].source).toBe("From 3 sessions in Project Mango, Sep");
    expect(out[1].source).toBeNull();
  });

  it("does not mutate its inputs", () => {
    const before = JSON.stringify({ sampleStats, story });
    applyNicknames(sampleStats, story, [A(sampleStats.projects[0].project, "Z")]);
    expect(JSON.stringify({ sampleStats, story })).toBe(before);
  });
});

describe("findLeaks", () => {
  it("returns hidden names still present, whole words only", () => {
    expect(findLeaks(["Project Mango shipped", "copperline at 2am"], ["Copperline", "Nightjar"])).toEqual(["Copperline"]);
    expect(findLeaks(["Copperlines"], ["Copperline"])).toEqual([]);
  });

  it("finds a hidden folder name however the text spaces or cases it", () => {
    expect(findLeaks(["Maple Harbor shipped"], ["MapleHarbor"])).toEqual(["MapleHarbor"]);
    expect(findLeaks(["an maple-harbor build"], ["MapleHarbor"])).toEqual(["MapleHarbor"]);
    expect(findLeaks(["MAPLE HARBOR's year"], ["MapleHarbor"])).toEqual(["MapleHarbor"]);
    expect(findLeaks(["Tide Pools too"], ["Tide-Pools"])).toEqual(["Tide-Pools"]);
    expect(findLeaks(["Quill Work"], ["QuillWork"])).toEqual(["QuillWork"]);
  });

  it("finds a one-word folder name written as several words", () => {
    for (const t of ["LanternFish's map", "Lantern Fish", "lantern-fish"]) expect(findLeaks([t], ["lanternfish"])).toEqual(["lanternfish"]);
    expect(findLeaks(["lanternfishs", "Lantern Fishs"], ["lanternfish"])).toEqual([]);
  });

  it("matches an all-digit name only as a whole word", () => {
    expect(findLeaks(["10 sessions"], ["0"])).toEqual([]);
    expect(findLeaks(["Project 0 shipped"], ["0"])).toEqual(["0"]);
  });
});

describe("findLeaks and replaceNames on unusual names", () => {
  const nfd = (t: string) => t.normalize("NFD");
  const long = "Project" + "Segment".repeat(200);
  // [hidden name, text, findLeaks flags it, replaceNames output with nickname "ZZ"]
  const cases: [string, string, boolean, string][] = [
    ["Copperline", "Copperline shipped", true, "ZZ shipped"],
    ["Copperline", "copperline's build", true, "ZZ's build"],
    ["Copperline", "Copperlines", false, "Copperlines"],
    ["C++", "C++ rewrite", true, "ZZ rewrite"],
    ["C#Tool", "C#Tool done", true, "ZZ done"],
    ["a.b", "a.b shipped", true, "ZZ shipped"],
    ["(paren)", "(paren) x", true, "ZZ x"],
    ["$money[1]", "$money[1] up", true, "ZZ up"],
    ["Sam's App", "Sam's App shipped", true, "ZZ shipped"],
    ["Foo+Bar", "Foo+Bar shipped", true, "ZZ shipped"],
    ["Foo&Bar", "Foo&Bar", true, "ZZ"],
    ["Foo (Beta)", "Foo (Beta) shipped", true, "ZZ shipped"],
    ["foo/bar", "foo/bar", true, "ZZ"],
    ["Café", "CAFÉ opened", true, "ZZ opened"],
    ["Ñoño", "Ñoño ran", true, "ZZ ran"],
    ["日本語", "日本語 shipped", true, "ZZ shipped"],
    ["日本/語", "日本/語 shipped", true, "ZZ shipped"],
    ["Ñ&Ñ", "Ñ&Ñ shipped", true, "ZZ shipped"],
    ["Über+Nacht", "Über+Nacht built", true, "ZZ built"],
    ["Δέλτα'Ω", "Δέλτα'Ω launched", true, "ZZ launched"],
    ["Δέλτα:Ω", "Δέλτα:Ω launched", true, "ZZ launched"],
    [nfd("Café"), `${nfd("Café")} opened`, true, "ZZ opened"],
    [nfd("Cafés"), nfd("Cafés"), true, "ZZ"],
    ["", "anything", false, "anything"],
    ["   ", "a   b", false, "a   b"],
    ["!!!", "wow !!! wow", true, "wow ZZ wow"],
    ["a", "a b c", true, "ZZ b c"],
    ["0", "10 sessions", false, "10 sessions"],
    ["0", "Project 0 at 10", true, "Project ZZ at 10"],
    [long, `${long} done`, true, "ZZ done"],
    ["MapleHarbor", "Maple Harbor shipped", true, "ZZ shipped"],
    // Flagged by the folded check but not swapped: the export stops rather than leaks.
    ["lanternfish", "Lantern Fish", true, "Lantern Fish"],
    ["Light house", "Light house", true, "ZZ"],
    ["x—y", "x—y shipped", true, "ZZ shipped"],
    ["x\u200by", "x\u200by", true, "ZZ"],
  ];

  it.each(cases)("%j in %j: flagged %s, swapped to %j", (name, text, leaks, replaced) => {
    expect(findLeaks([text], [name])).toEqual(leaks ? [name] : []);
    expect(replaceNames(text, [A(name, "ZZ")])).toBe(replaced);
  });
});

describe("namedProjects", () => {
  it("lists the top projects, latest night, longest session and story mentions once each", () => {
    const extra = { kind: "x", title: "t", body: `Worked on ${sampleStats.projects.at(-1)!.project} late.`, source: null };
    const names = namedProjects(sampleStats, [extra]);
    expect(new Set(names).size).toBe(names.length);
    for (const p of sampleStats.projects.slice(0, 5)) expect(names).toContain(p.project);
    if (sampleStats.latestNight) expect(names).toContain(sampleStats.latestNight.project);
    expect(names).toContain(sampleStats.projects.at(-1)!.project);
  });
});

describe("sameName", () => {
  it("ignores case, spacing and punctuation", () => {
    expect(sameName("Lantern Fish", "lanternfish")).toBe(true);
    expect(sameName("lantern-fish", "LanternFish")).toBe(true);
    expect(sameName("LanternFishs", "LanternFish")).toBe(false);
    expect(sameName("", "")).toBe(false);
  });
});

describe("withSpellings", () => {
  it("adds each hidden display name's folder spellings, once", () => {
    expect(withSpellings(["LanternFish", "Copperline"], { LanternFish: ["lanternfish", "lf-wt"], Other: ["x"] })).toEqual([
      "LanternFish",
      "lanternfish",
      "lf-wt",
      "Copperline",
    ]);
  });
});

describe("applyNicknames: top tools", () => {
  it("swaps a hidden project's name inside an MCP tool's shown name", () => {
    const stats = { ...sampleStats, topTools: [{ name: "Bash", count: 9 }, { name: "mcp__x__copperline_search", count: 3 }] };
    const out = applyNicknames(stats, [], [{ project: "Copperline", nickname: "Lantern" }]);
    expect(out.stats.topTools.map((t) => t.name)).toEqual(["Bash", "Lantern search (MCP)"]);
  });
});
