import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Stats } from "@/lib/stats";
import { setPrivateTerms } from "@/lib/redact";
import { sampleStats } from "./sample-stats";

const account = vi.hoisted(() => ({ username: "jdoe", home: "/Users/Jane.Doe" }));

vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();
  const userInfo = () => {
    if (account.username === "THROW") throw new Error("no passwd entry");
    return { ...actual.userInfo(), username: account.username };
  };
  const homedir = () => account.home;
  return { ...actual, userInfo, homedir, default: { ...actual, userInfo, homedir } };
});

const { cleanProjectName, cleanToolName, loadStats, STATS_PATH } = await import("./load-stats");

beforeEach(() => {
  vi.stubEnv("USER", "jdoe");
  vi.stubEnv("LOGNAME", "jdoe");
  vi.stubEnv("USERNAME", "");
  vi.stubEnv("HOME", "/Users/Jane.Doe");
});

afterEach(() => {
  vi.unstubAllEnvs();
  setPrivateTerms(null);
});

describe("cleanProjectName", () => {
  beforeEach(() => {
    account.username = "jdoe";
    account.home = "/Users/Jane.Doe";
  });

  it("replaces the account username, any case", () => {
    expect(cleanProjectName("jdoe")).toBe("Home folder");
    expect(cleanProjectName("JDoe")).toBe("Home folder");
  });

  it("replaces the home folder name, any case", () => {
    expect(cleanProjectName("Jane.Doe")).toBe("Home folder");
    expect(cleanProjectName("jane.doe")).toBe("Home folder");
  });

  it("still scrubs the home folder name when the username lookup throws", () => {
    account.username = "THROW";
    expect(cleanProjectName("Jane.Doe")).toBe("Home folder");
    expect(cleanProjectName("Copperline")).toBe("Copperline");
  });

  it.each(["jdoe-site", "notes_jdoe", "Jane.Doe-blog", "my jdoe app", "JDOE.github.io"])(
    "replaces a name containing a home-folder segment: %s",
    (name) => {
      expect(cleanProjectName(name)).toBe("Unnamed project");
    },
  );

  it("does not match the home-folder name inside a longer word", () => {
    expect(cleanProjectName("jdoesite")).toBe("jdoesite");
    expect(cleanProjectName("superjdoe")).toBe("superjdoe");
  });

  it.each(["/Users/someone/x", "-Users-someone/Developer", "C:\\Users\\someone", "a/b", "back\\slash"])(
    "replaces a path-looking name %s",
    (name) => {
      expect(cleanProjectName(name)).toBe("Unnamed project");
    },
  );

  it.each(["someone@example.com", "me@work", "@handle"])("replaces email-looking name %s", (name) => {
    expect(cleanProjectName(name)).toBe("Unnamed project");
  });

  it.each(["555-123-4567", "(555) 123-4567", "+1 555 123 4567", "5551234567", "555.123.4567", "call 555 123 4567"])(
    "replaces phone-looking name %s",
    (name) => {
      expect(cleanProjectName(name)).toBe("Unnamed project");
    },
  );

  it.each(["2026-10-14 555 123 4567", "notes 2026-10-14 (555) 123-4567", "2026-10-14 +1 555 123 4567"])(
    "still replaces a phone next to a date: %s",
    (name) => {
      expect(cleanProjectName(name)).toBe("Unnamed project");
    },
  );

  it.each(["2026-10-14", "2026-10-14T03:47", "2026-10-14T03:47:12Z", "2026-10-14 03:47:12.123+05:30", "notes-2026-10-14", "2026-10-14 to 2026-10-20"])(
    "keeps ISO-date name %s",
    (name) => {
      expect(cleanProjectName(name)).toBe(name);
    },
  );

  it.each(["Copperline", "MapleHarbor", "lanternfish", "Tide-Pools", "web3", "app-2026", "v1.2.3", "1234567"])(
    "keeps ordinary name %s",
    (name) => {
      expect(cleanProjectName(name)).toBe(name);
    },
  );

  it("does not treat an empty name as the home folder", () => {
    account.username = "";
    account.home = "/";
    expect(cleanProjectName("")).toBe("");
  });
});

describe("loadStats", () => {
  let dir: string;

  beforeEach(async () => {
    account.username = "jdoe";
    account.home = "/Users/Jane.Doe";
    dir = await mkdtemp(path.join(tmpdir(), "cahoots-load-stats-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    await mkdir(path.join(dir, "data"), { recursive: true });
    await writeFile(path.join(dir, "data", "private-terms.txt"), "Wibblesworth Pennyfeather\n");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  async function put(content: string) {
    await mkdir(path.join(dir, "data"), { recursive: true });
    await writeFile(path.join(dir, STATS_PATH), content);
  }

  function personalStats(): Stats {
    return {
      ...structuredClone(sampleStats),
      projects: [
        { project: "jdoe", sessions: 5, prompts: 1, messages: 1, commits: 0 },
        { project: "someone@example.com", sessions: 4, prompts: 1, messages: 1, commits: 0 },
        { project: "Copperline", sessions: 3, prompts: 1, messages: 1, commits: 2 },
      ],
      latestNight: { ...sampleStats.latestNight!, project: "Jane.Doe" },
      longestSession: {
        ...sampleStats.longestSession!,
        sessionId: "2f1c9a7e-0b4d-4e8f-9a61-3c5d7e9f1a2b",
        project: "555-123-4567",
      },
    };
  }

  it("reads data/stats.json from the working directory", async () => {
    await put(JSON.stringify(sampleStats));
    const result = await loadStats();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stats.totals).toEqual(sampleStats.totals);
    expect(result.stats.projects).toEqual(sampleStats.projects);
  });

  it("scrubs personal project names everywhere they appear", async () => {
    await put(JSON.stringify(personalStats()));
    const result = await loadStats();
    if (!result.ok) throw new Error("expected ok");
    expect(result.stats.projects.map((p) => p.project)).toEqual(["Home folder", "Unnamed project", "Copperline"]);
    expect(result.stats.latestNight?.project).toBe("Home folder");
    expect(result.stats.longestSession?.project).toBe("Unnamed project");
    const json = JSON.stringify(result.stats);
    for (const leak of ["jdoe", "Jane.Doe", "someone@example.com", "555-123-4567"]) {
      expect(json).not.toContain(leak);
    }
  });

  it("drops the session id before the stats reach the page", async () => {
    await put(JSON.stringify(personalStats()));
    const result = await loadStats();
    if (!result.ok) throw new Error("expected ok");
    expect(result.stats.longestSession?.sessionId).toBe("");
    expect(JSON.stringify(result.stats)).not.toContain("2f1c9a7e");
  });

  it("keeps the other fields of the scrubbed records", async () => {
    await put(JSON.stringify(personalStats()));
    const result = await loadStats();
    if (!result.ok) throw new Error("expected ok");
    expect(result.stats.longestSession).toMatchObject({ start: sampleStats.longestSession!.start, activeMs: 22_320_000 });
    expect(result.stats.latestNight).toMatchObject({ localTime: "03:47", source: "commit" });
    expect(result.stats.projects[2]).toEqual({ project: "Copperline", sessions: 3, prompts: 1, messages: 1, commits: 2 });
  });

  it("allows missing optional records", async () => {
    await put(JSON.stringify({ ...sampleStats, latestNight: null, longestSession: null }));
    const result = await loadStats();
    if (!result.ok) throw new Error("expected ok");
    expect(result.stats.latestNight).toBeNull();
    expect(result.stats.longestSession).toBeNull();
  });

  it("reports a missing file", async () => {
    expect(await loadStats()).toEqual({ ok: false, reason: "missing" });
  });

  it.each([
    ['{"projects": [{"project": Zebulon Quartermaine}]}'],
    ['{"totals": {}, "projects": ["Zebulon Quartermaine", "zq@example.com" "555-867-5309"]}'],
    ['{"totals": {}, "projects": [], "note": "Zebulon Quartermaine"'],
    ["Zebulon Quartermaine"],
    [""],
  ])("reports malformed JSON with a fixed message that quotes none of the file: %s", async (content) => {
    await put(content);
    const result = await loadStats();
    expect(result).toEqual({ ok: false, reason: "invalid", detail: "It isn't valid JSON." });
    if (result.ok) return;
    for (const leak of ["Zebulon", "Quartermaine", "zq@", "867", "projects", "totals", "position", "token"]) {
      expect(result.detail).not.toContain(leak);
    }
  });

  it.each([
    ["null", "null"],
    ["an array", "[]"],
    ["a number", "42"],
    ["no totals", JSON.stringify({ projects: [] })],
    ["projects not an array", JSON.stringify({ totals: {}, projects: {} })],
  ])("reports %s as not stats output", async (_label, content) => {
    await put(content);
    expect(await loadStats()).toEqual({ ok: false, reason: "invalid", detail: "It doesn't look like stats output." });
  });
});

describe("privacy hardening", () => {
  let dir: string;

  beforeEach(async () => {
    account.username = "jdoe";
    account.home = "/Users/Jane.Doe";
    dir = await mkdtemp(path.join(tmpdir(), "cahoots-load-stats-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    await mkdir(path.join(dir, "data"), { recursive: true });
    await terms("Wibblesworth Pennyfeather\n");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  const put = (stats: unknown) => writeFile(path.join(dir, STATS_PATH), JSON.stringify(stats));
  const terms = (text: string) => writeFile(path.join(dir, "data", "private-terms.txt"), text);

  async function load(stats: unknown) {
    await put(stats);
    const result = await loadStats();
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    return result.stats;
  }

  it.each(["5551-23-4567", "2026-13-45 5555", "+1 2026-10-14 5555", "1-2026-10-14-5555"])(
    "a phone that contains a date-like run is still scrubbed: %s",
    (name) => {
      expect(cleanProjectName(name)).toBe("Unnamed project");
    },
  );

  it.each(["jdoe2026", "2026jdoe", "jdoe1-site", "site_JDOE99"])("the account name next to digits is a segment: %s", (name) => {
    expect(cleanProjectName(name)).toBe("Unnamed project");
  });

  it.each(["jdoe~site", "jdoe+site", "jdoe:site", "jdoe,site", "(jdoe)", "jdoe's site"])(
    "any non-letter separator counts: %s",
    (name) => {
      expect(cleanProjectName(name)).toBe("Unnamed project");
    },
  );

  it.each(["ＪＤＯＥ-site", "ｊｄｏｅ", "JDOE-site"])("unicode compatibility forms and case are folded: %s", (name) => {
    expect(cleanProjectName(name)).not.toBe(name);
  });

  it.each(["%6Adoe-site", "jdoe%40example.com", "Jane%2EDoe", "name%40example.com"])(
    "percent-encoded names are checked decoded: %s",
    (name) => {
      expect(["Home folder", "Unnamed project"]).toContain(cleanProjectName(name));
    },
  );

  it.each(["name(at)example.com", "name [at] example [dot] com", "name{at}example.com", "name (AT) example.com"])(
    "obfuscated emails are scrubbed: %s",
    (name) => {
      expect(cleanProjectName(name)).toBe("Unnamed project");
    },
  );

  it.each(["+44 20 7946 0958", "07946095812", "555.123.4567", "+1 (555) 123-4567"])("phone variant %s", (name) => {
    expect(cleanProjectName(name)).toBe("Unnamed project");
  });

  it.each(["jdoe+tag@example.com", "first.last@example.co.uk"])("email variant %s", (name) => {
    expect(cleanProjectName(name)).toBe("Unnamed project");
  });

  it("falls back to the environment when os lookups fail", () => {
    account.username = "THROW";
    account.home = "/";
    expect(cleanProjectName("jdoe")).toBe("Home folder");
    expect(cleanProjectName("jdoe-site")).toBe("Unnamed project");
  });

  it("runs the real redactor too (street addresses)", () => {
    expect(cleanProjectName("123 Main Street")).toBe("Unnamed project");
  });

  it("treats a loosely spelled private term in a project name as unsafe", async () => {
    await terms("Bramblefold\n");
    const stats = await load({
      ...sampleStats,
      projects: [{ project: "Bramble-fold", sessions: 1, prompts: 1, messages: 1, commits: 0 }],
    });
    expect(stats.projects[0].project).toBe("Unnamed project");
  });

  it("applies the private-terms file from data/", async () => {
    await terms("# people\nZebulon Quartermaine\nZebulon\n");
    const stats = await load({
      ...sampleStats,
      projects: [{ project: "zebulon-notes", sessions: 1, prompts: 1, messages: 1, commits: 0 }],
      topTools: [{ name: "mcp__zebulon__read", count: 3 }],
    });
    expect(stats.projects[0].project).toBe("Unnamed project");
    expect(stats.topTools[0].name).toBe("Unnamed tool");
    expect(JSON.stringify(stats).toLowerCase()).not.toContain("zebulon");
  });

  it("fails closed when there is no private-terms file, so no terms are loaded", async () => {
    await rm(path.join(dir, "data", "private-terms.txt"));
    await put(sampleStats);
    expect(await loadStats()).toEqual({ ok: false, reason: "private-terms" });
  });

  it("loads without a terms file when setup recorded \"I have nothing to add\"", async () => {
    await rm(path.join(dir, "data", "private-terms.txt"));
    await writeFile(path.join(dir, "data", "settings.json"), JSON.stringify({ noPrivateTerms: true }));
    await put(sampleStats);
    expect((await loadStats()).ok).toBe(true);
  });

  it("still fails closed on an unusable terms file when setup recorded \"I have nothing to add\"", async () => {
    await writeFile(path.join(dir, "data", "settings.json"), JSON.stringify({ noPrivateTerms: true }));
    await terms("a\n");
    await put(sampleStats);
    expect(await loadStats()).toEqual({ ok: false, reason: "private-terms" });
  });

  it("fails closed with a fixed message when the private-terms file is unusable", async () => {
    await terms("a\n");
    await put(sampleStats);
    expect(await loadStats()).toEqual({ ok: false, reason: "private-terms" });
  });

  it("never echoes the terms themselves when failing", async () => {
    await put(sampleStats);
    await terms("Zebulon Quartermaine\nx\n");
    const result = await loadStats();
    expect(result).toEqual({ ok: false, reason: "private-terms" });
    expect(JSON.stringify(result)).not.toContain("Zebulon");
  });

  it("fails closed when the private-terms file is empty or not a file", async () => {
    await put(sampleStats);
    await terms("# nothing yet\n");
    expect(await loadStats()).toEqual({ ok: false, reason: "private-terms" });
    await rm(path.join(dir, "data", "private-terms.txt"));
    await mkdir(path.join(dir, "data", "private-terms.txt"));
    expect(await loadStats()).toEqual({ ok: false, reason: "private-terms" });
  });

  it("scrubs tool names, including MCP server names", async () => {
    const stats = await load({
      ...sampleStats,
      topTools: [
        { name: "Bash", count: 9 },
        { name: "mcp__claude-in-chrome__computer", count: 8 },
        { name: "mcp__jdoe-server__read", count: 7 },
        { name: "mcp__mail__someone@example.com", count: 6 },
        { name: "/Users/jdoe/bin/tool", count: 5 },
        { name: "mcp__x__555-123-4567", count: 4 },
      ],
    });
    expect(stats.topTools).toEqual([
      { name: "Bash", count: 9 },
      { name: "mcp__claude-in-chrome__computer", count: 8 },
      { name: "Unnamed tool", count: 7 },
      { name: "Unnamed tool", count: 6 },
      { name: "Unnamed tool", count: 5 },
      { name: "Unnamed tool", count: 4 },
    ]);
  });

  it("cleanToolName keeps ordinary tools", () => {
    expect(cleanToolName("Read")).toBe("Read");
    expect(cleanToolName("mcp__fs__read_text_file")).toBe("mcp__fs__read_text_file");
  });

  it("passes only known fields to the page", async () => {
    const stats = await load({
      ...sampleStats,
      cwd: "/Users/jdoe/Developer",
      totals: { ...sampleStats.totals, owner: "LEAK-totals" },
      projects: [{ ...sampleStats.projects[0], path: "LEAK-project-path", sessionIds: ["LEAK-sid"] }],
      busiestDay: { ...sampleStats.busiestDay!, note: "LEAK-busiest" },
      latestNight: { ...sampleStats.latestNight!, sessionId: "LEAK-night", cwd: "LEAK-night-cwd" },
      longestSession: { ...sampleStats.longestSession!, cwd: "LEAK-session-cwd", sessionId: "LEAK-session-id" },
      topTools: [{ name: "Bash", count: 1, input: "LEAK-tool-input" }],
      longestStreak: { ...sampleStats.longestStreak!, extra: "LEAK-streak" },
      range: { ...sampleStats.range!, extra: "LEAK-range" },
    });
    const json = JSON.stringify(stats);
    expect(json).not.toContain("LEAK");
    expect(json).not.toContain("/Users/jdoe");
    expect(Object.keys(stats).sort()).toEqual(
      ["busiestDay", "latestNight", "longestSession", "longestStreak", "projects", "range", "sessionsSince", "timeZone", "topTools", "totals"],
    );
    expect(stats.range).toEqual(sampleStats.range);
    expect(stats.longestSession).toEqual({ ...sampleStats.longestSession!, sessionId: "" });
    expect(stats.totals).toEqual(sampleStats.totals);
  });

  it("drops a range that isn't two plain dates", async () => {
    expect((await load({ ...sampleStats, range: { start: "Sam's birthday", end: "2026-10-21" } })).range).toBeNull();
    expect((await load({ ...sampleStats, range: undefined })).range).toBeNull();
  });

  it("keeps sessionsSince only when it is a plain date", async () => {
    expect((await load({ ...sampleStats, sessionsSince: "2026-10-06" })).sessionsSince).toBe("2026-10-06");
    expect((await load({ ...sampleStats, sessionsSince: "someone@example.com" })).sessionsSince).toBeNull();
    expect((await load(sampleStats)).sessionsSince).toBeNull();
  });

  it.each(["someone@example.com", "Not/A_Zone", "", "<script>"])("replaces an unusable time zone %j with UTC", async (timeZone) => {
    expect((await load({ ...sampleStats, timeZone })).timeZone).toBe("UTC");
  });

  it("keeps a real time zone", async () => {
    expect((await load(sampleStats)).timeZone).toBe("America/New_York");
  });
});
