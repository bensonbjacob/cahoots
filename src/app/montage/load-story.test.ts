import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPrivateTerms } from "@/lib/redact";
import { sampleStats } from "./sample-stats";

const db = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  calls: [] as unknown[][],
}));

vi.mock("@/lib/supabase/server", () => ({ createServiceClient: db.createServiceClient }));

vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();
  const userInfo = () => ({ ...actual.userInfo(), username: "jdoe" });
  const homedir = () => "/Users/jdoe";
  return { ...actual, userInfo, homedir, default: { ...actual, userInfo, homedir } };
});

const { applyNameMap, loadStoryCards } = await import("./load-story");
const { applyNicknames, findLeaks, withSpellings } = await import("@/lib/share/names");

const TZ = "America/New_York";

type Result = { data: unknown; error: unknown };

/** Records the query chain and resolves the final call with `result`. */
function client(result: Result | ((signal: AbortSignal) => Promise<Result>)) {
  const query = {
    select: (...a: unknown[]) => (db.calls.push(["select", ...a]), query),
    order: (...a: unknown[]) => (db.calls.push(["order", ...a]), query),
    limit: (...a: unknown[]) => (db.calls.push(["limit", ...a]), query),
    abortSignal: (signal: AbortSignal) => {
      db.calls.push(["abortSignal", signal]);
      return typeof result === "function" ? result(signal) : Promise.resolve(result);
    },
  };
  return { from: (table: string) => (db.calls.push(["from", table]), query) };
}

function row(over: Record<string, unknown> = {}) {
  return {
    kind: "hardest_bug",
    title: "The loop",
    body: "It kept looping.",
    created_at: "2026-10-09T23:00:00Z",
    citations: [
      { chunkId: "c1", sourceKind: "session", externalId: "s1", project: "Copperline", occurredAt: "2026-09-15T17:00:00Z" },
    ],
    ...over,
  };
}

let dir: string;
const terms = async (text: string) => {
  await mkdir(path.join(dir, "data"), { recursive: true });
  await writeFile(path.join(dir, "data", "private-terms.txt"), text);
};

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "cahoots-load-story-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  db.calls = [];
  db.createServiceClient.mockReset();
  await terms("Wibblesworth Pennyfeather\n");
});

afterEach(async () => {
  vi.restoreAllMocks();
  setPrivateTerms(null);
  await rm(dir, { recursive: true, force: true });
});

describe("loadStoryCards: failures return [] without throwing", () => {
  it("env missing (client factory throws)", async () => {
    db.createServiceClient.mockImplementation(() => {
      throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
    });
    await expect(loadStoryCards(TZ)).resolves.toEqual([]);
  });

  it("DB unreachable (query rejects)", async () => {
    db.createServiceClient.mockReturnValue(client(() => Promise.reject(new TypeError("fetch failed"))));
    await expect(loadStoryCards(TZ)).resolves.toEqual([]);
  });

  it("query returns an error", async () => {
    db.createServiceClient.mockReturnValue(client({ data: null, error: { message: 'relation "cards" does not exist' } }));
    await expect(loadStoryCards(TZ)).resolves.toEqual([]);
  });

  it("query returns no data", async () => {
    db.createServiceClient.mockReturnValue(client({ data: null, error: null }));
    await expect(loadStoryCards(TZ)).resolves.toEqual([]);
  });

  it("empty table", async () => {
    db.createServiceClient.mockReturnValue(client({ data: [], error: null }));
    await expect(loadStoryCards(TZ)).resolves.toEqual([]);
  });

  it("times out after 2 seconds", async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    db.createServiceClient.mockReturnValue(
      client(
        (signal) =>
          new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason ?? new Error("aborted")))),
      ),
    );
    const pending = loadStoryCards(TZ);
    await vi.waitFor(() => expect(timeout).toHaveBeenCalledWith(2000));
    controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
    await expect(pending).resolves.toEqual([]);
  });
});

describe("loadStoryCards: data/cards.json", () => {
  const save = (body: string) => writeFile(path.join(dir, "data", "cards.json"), body);
  it("uses the file, newest of each kind, and never opens the database", async () => {
    await save(JSON.stringify([row({ title: "Old" }), row({ title: "New" })]));
    expect((await loadStoryCards(TZ)).map((c) => c.title)).toEqual(["New"]);
    expect(db.createServiceClient).not.toHaveBeenCalled();
  });
  it("still drops a card that names a private term", async () => {
    await save(JSON.stringify([row({ body: "With Wibblesworth Pennyfeather." })]));
    expect(await loadStoryCards(TZ)).toEqual([]);
  });
  it("shows no story cards for a damaged file", async () => {
    await save("{oops");
    expect(await loadStoryCards(TZ)).toEqual([]);
  });
});

describe("loadStoryCards: query", () => {
  it("asks for the newest 100 cards with only the columns it needs", async () => {
    db.createServiceClient.mockReturnValue(client({ data: [], error: null }));
    await loadStoryCards(TZ);
    expect(db.calls.slice(0, 4)).toEqual([
      ["from", "cards"],
      ["select", "kind, title, body, citations, created_at"],
      ["order", "created_at", { ascending: false }],
      ["limit", 100],
    ]);
    expect(db.calls[4][0]).toBe("abortSignal");
    expect(db.calls[4][1]).toBeInstanceOf(AbortSignal);
  });
});

describe("loadStoryCards: private terms", () => {
  it("returns [] without a terms file and never queries", async () => {
    await rm(path.join(dir, "data", "private-terms.txt"));
    db.createServiceClient.mockReturnValue(client({ data: [row()], error: null }));
    await expect(loadStoryCards(TZ)).resolves.toEqual([]);
    expect(db.createServiceClient).not.toHaveBeenCalled();
  });

  it("loads without a terms file when setup recorded \"I have nothing to add\"", async () => {
    await rm(path.join(dir, "data", "private-terms.txt"));
    await writeFile(path.join(dir, "data", "settings.json"), JSON.stringify({ noPrivateTerms: true }));
    db.createServiceClient.mockReturnValue(client({ data: [row()], error: null }));
    expect(await loadStoryCards(TZ)).toHaveLength(1);
  });
});

describe("loadStoryCards: rows", () => {
  it("drops cards that spell a private term loosely in the title or body", async () => {
    await terms("Bramblefold\n");
    db.createServiceClient.mockReturnValue(
      client({
        data: [
          row({ title: "Bramble-fold launch" }),
          row({ body: "You shipped B r a m b l e f o l d." }),
          row({ title: "Fine" }),
        ],
        error: null,
      }),
    );
    expect((await loadStoryCards(TZ)).map((c) => c.title)).toEqual(["Fine"]);
  });

  it("scrubs a loosely spelled private term in a cited project name", async () => {
    await terms("Bramblefold\n");
    const c = { chunkId: "c", sourceKind: "session", externalId: "e", project: "Bramble-fold", occurredAt: null };
    db.createServiceClient.mockReturnValue(client({ data: [row({ citations: [c] })], error: null }));
    expect((await loadStoryCards(TZ))[0].source).toBe("From 1 session in Unnamed project");
  });

  it("skips rows missing a string kind, title or body", async () => {
    db.createServiceClient.mockReturnValue(
      client({
        data: [
          row({ kind: null }),
          row({ kind: 7 }),
          row({ title: undefined }),
          row({ body: { text: "x" } }),
          row({ kind: "biggest_launch", title: "Good" }),
        ],
        error: null,
      }),
    );
    const out = await loadStoryCards(TZ);
    expect(out.map((c) => c.title)).toEqual(["Good"]);
  });

  it("treats non-array citations as none", async () => {
    db.createServiceClient.mockReturnValue(client({ data: [row({ citations: { oops: true } })], error: null }));
    expect(await loadStoryCards(TZ)).toEqual([
      { kind: "hardest_bug", title: "The loop", body: "It kept looping.", source: null },
    ]);
  });

  it("keeps the newest card of each kind", async () => {
    db.createServiceClient.mockReturnValue(
      client({ data: [row({ title: "Newer" }), row({ title: "Older" })], error: null }),
    );
    expect((await loadStoryCards(TZ)).map((c) => c.title)).toEqual(["Newer"]);
  });

  it("scrubs personal project names in citations", async () => {
    const cite = (project: string) => ({ chunkId: project, sourceKind: "session", externalId: project, project, occurredAt: null });
    db.createServiceClient.mockReturnValue(
      client({ data: [row({ kind: "a", citations: [cite("jdoe")] }), row({ kind: "b", citations: [cite("me@example.com")] }), row({ kind: "c", citations: [cite("555-123-4567"), cite("Copperline")] })], error: null }),
    );
    const out = await loadStoryCards(TZ);
    expect(out.map((c) => c.source)).toEqual([
      "From 1 session in Home folder",
      "From 1 session in Unnamed project",
      "From 2 sessions in Unnamed project and Copperline",
    ]);
  });

  it("sends no identifiers, hashes or paths to the page", async () => {
    const hash = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
    db.createServiceClient.mockReturnValue(
      client({
        data: [
          row({
            citations: [
              { chunkId: hash, sourceKind: "session", externalId: "/Users/someone/.claude/projects/x/1.jsonl", project: "Copperline", occurredAt: "2026-09-15T17:00:00Z" },
              { chunkId: "c2", sourceKind: "commit", externalId: `/Users/someone/Developer/x@${hash}`, project: "Copperline", occurredAt: "2026-10-01T17:00:00Z" },
            ],
          }),
        ],
        error: null,
      }),
    );
    const out = await loadStoryCards(TZ);
    expect(out[0].source).toBe("From 1 session and 1 commit in Copperline, Sep–Oct");
    const json = JSON.stringify(out);
    for (const leak of ["/Users", "someone", hash, "c2", "created_at", "2026-10-10"]) {
      expect(json).not.toContain(leak);
    }
  });

  it("formats months in the given time zone", async () => {
    db.createServiceClient.mockReturnValue(
      client({ data: [row({ citations: [{ chunkId: "c", sourceKind: "note", externalId: "n", project: "", occurredAt: "2026-10-01T02:00:00Z" }] })], error: null }),
    );
    expect((await loadStoryCards(TZ))[0].source).toBe("From 1 note, Sep");
    expect((await loadStoryCards("UTC"))[0].source).toBe("From 1 note, Oct");
  });
});

describe("loadStoryCards: redaction", () => {
  it("drops cards whose title or body still holds anything the redactor catches", async () => {
    db.createServiceClient.mockReturnValue(
      client({
        data: [
          row({ kind: "a", title: "Mail someone@example.com" }),
          row({ kind: "b", body: "Call 555-123-4567 tomorrow." }),
          row({ kind: "c", body: "Shipped from 123 Main Street." }),
          row({ kind: "d", title: "Clean" }),
        ],
        error: null,
      }),
    );
    const out = await loadStoryCards(TZ);
    expect(out.map((c) => c.kind)).toEqual(["d"]);
    expect(JSON.stringify(out)).not.toMatch(/example\.com|555-123|Main Street/);
  });

  it("applies the private-terms file from data/ to titles and bodies", async () => {
    await terms("Zebulon Quartermaine\n");
    db.createServiceClient.mockReturnValue(
      client({ data: [row({ kind: "a", body: "Zebulon   quartermaine helped." }), row({ kind: "b" })], error: null }),
    );
    expect((await loadStoryCards(TZ)).map((c) => c.kind)).toEqual(["b"]);
  });

  it.each([["a\n"], ["# only a comment\n"]])("fails closed to [] when the private-terms file is unusable: %j", async (text) => {
    await terms(text);
    db.createServiceClient.mockReturnValue(client({ data: [row()], error: null }));
    await expect(loadStoryCards(TZ)).resolves.toEqual([]);
  });

  it("scrubs citation project names that only the private terms catch", async () => {
    await terms("Zebulon\n");
    const c = { chunkId: "c", sourceKind: "session", externalId: "e", project: "zebulon-site", occurredAt: null };
    db.createServiceClient.mockReturnValue(client({ data: [row({ citations: [c] })], error: null }));
    expect((await loadStoryCards(TZ))[0].source).toBe("From 1 session in Unnamed project");
  });
});

describe("loadStoryCards: project names", () => {
  const cite = (project: string) => ({ chunkId: "c", sourceKind: "session" as const, externalId: "e", project, occurredAt: null });
  const names = {
    renames: [
      { from: "lanternfish", to: "LanternFish" },
      { from: "copy", to: "LanternFish" },
    ],
    hidden: ["secret-thing", "Secret Thing"],
    spellings: { LanternFish: ["lanternfish", "copy"] },
  };

  it("drops cards that mention a hidden project in any spelling, in text or citations", async () => {
    db.createServiceClient.mockReturnValue(
      client({
        data: [
          row({ kind: "a", body: "You fixed SecretThing at 2am." }),
          row({ kind: "b", citations: [cite("secret-thing")] }),
          row({ kind: "c" }),
        ],
        error: null,
      }),
    );
    expect((await loadStoryCards(TZ, names)).map((c) => c.kind)).toEqual(["c"]);
  });

  it("writes old spellings as the chosen name in the title, body and source", async () => {
    db.createServiceClient.mockReturnValue(
      client({ data: [row({ title: "lanternfish ships", body: "The lanternfish deploy.", citations: [cite("copy")] })], error: null }),
    );
    const [card] = await loadStoryCards(TZ, names);
    expect(card).toMatchObject({ title: "LanternFish ships", body: "The LanternFish deploy.", source: "From 1 session in LanternFish" });
  });

  it("leaves a merged folder's plain-word name alone unless the card cites it", () => {
    const base = { kind: "k", title: "t", citations: [] as ReturnType<typeof cite>[] };
    const [uncited] = applyNameMap([{ ...base, body: "You fixed the copy button." }], names);
    expect(uncited.body).toBe("You fixed the copy button.");
    const [cited] = applyNameMap([{ ...base, body: "Work on copy.", citations: [cite("copy")] }], names);
    expect(cited.body).toBe("Work on LanternFish.");
  });

  it("matches a citation's project whole, not as part of another name", () => {
    const [card] = applyNameMap([{ kind: "k", title: "t", body: "b", citations: [cite("copy-tool")] }], names);
    expect(card.citations[0].project).toBe("copy-tool");
  });
});

describe("regression: a project written two ways", () => {
  it('"Lantern Fish" in a story is swapped for the nickname, not blocked, once lanternfish is named LanternFish', () => {
    const names = { renames: [{ from: "lanternfish", to: "LanternFish" }], hidden: [], spellings: { LanternFish: ["lanternfish"] } };
    const stored = [
      {
        kind: "biggest_launch",
        title: "Lantern Fish goes live",
        body: "You shipped lanternfish, and Lantern Fish finally had users.",
        citations: [{ chunkId: "c", sourceKind: "session" as const, externalId: "e", project: "lanternfish", occurredAt: null }],
      },
    ];
    const [card] = applyNameMap(stored, names);
    const story = [{ kind: card.kind, title: card.title, body: card.body, source: "From 1 session in LanternFish" }];
    const stats = { ...sampleStats, projects: [{ project: "LanternFish", sessions: 3, prompts: 3, messages: 9, commits: 1 }] };
    const shown = applyNicknames(stats, story, [{ project: "LanternFish", nickname: "Skylark" }]);
    const text = [shown.story[0].title, shown.story[0].body, shown.story[0].source!];
    expect(text.join(" ")).not.toMatch(/lantern/i);
    expect(shown.story[0].title).toBe("Skylark goes live");
    expect(findLeaks(text, withSpellings(["LanternFish"], names.spellings))).toEqual([]);
  });
});
