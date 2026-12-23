import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DetectedProject } from "@/lib/projects/catalog";

const files = vi.hoisted(() => ({
  loadCatalog: vi.fn(),
  loadEdits: vi.fn(),
  saveCatalog: vi.fn(),
  saveEdits: vi.fn(),
  writeJson: vi.fn(),
}));
const build = vi.hoisted(() => ({ buildStats: vi.fn() }));
vi.mock("@/lib/projects/files", () => files);
vi.mock("@/lib/stats/build", () => build);

import { GET, POST } from "./route";
import { getLaunchToken, LAUNCH_TOKEN_HEADER } from "@/lib/security/launch-token";

const p = (id: string): DetectedProject => ({
  id,
  folderName: id.split("/").pop()!,
  sessions: 1,
  commits: 0,
  lastActive: null,
  git: true,
  exists: true,
});
const catalog = [p("/c/app"), p("/c/app-wt")];

function req(method: "GET" | "POST", headers: Record<string, string> = {}, body?: unknown) {
  const origin: Record<string, string> = method === "POST" ? { origin: "http://localhost:3000" } : {};
  return new Request("http://localhost:3000/api/projects", {
    method,
    headers: { host: "localhost:3000", [LAUNCH_TOKEN_HEADER]: getLaunchToken(), ...origin, ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  files.loadCatalog.mockResolvedValue(catalog);
  files.loadEdits.mockResolvedValue({ projects: {} });
  build.buildStats.mockResolvedValue({ stats: { projects: [{ project: "app" }] }, catalog });
});

describe("local-only guard", () => {
  it.each([
    [{ host: "localhost:3000" }],
    [{ host: "127.0.0.1:3000", "x-forwarded-for": "::ffff:127.0.0.1" }],
    [{ host: "[::1]:3000", "x-forwarded-for": "::1" }],
    [{ host: "localhost:3000", origin: "http://localhost:3000" }],
  ])("allows %j", async (headers) => {
    expect((await GET(req("GET", headers))).status).toBe(200);
  });

  it.each([
    [{ host: "example.com" }],
    [{ host: "localhost.evil.test:3000" }],
    [{ host: "192.168.1.5:3000" }],
    [{ host: "localhost:3000", "x-forwarded-for": "203.0.113.9" }],
    [{ host: "localhost:3000", "x-forwarded-for": "127.0.0.1, 203.0.113.9" }],
    [{ host: "localhost:3000", origin: "https://evil.test" }],
    [{ host: "localhost:3000", origin: "http://localhost:4000" }],
    [{ host: "localhost:3000", origin: "null" }],
  ])("refuses %j", async (headers) => {
    expect((await GET(req("GET", headers))).status).toBe(403);
    expect((await POST(req("POST", headers, { projects: {} }))).status).toBe(403);
    expect(files.saveEdits).not.toHaveBeenCalled();
  });

  it("refuses a save with no Origin", async () => {
    const res = await POST(
      new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: { host: "localhost:3000" },
        body: JSON.stringify({ projects: {} }),
      }),
    );
    expect(res.status).toBe(403);
    expect(files.saveEdits).not.toHaveBeenCalled();
  });
});

describe("GET", () => {
  it("returns the catalog and the edits", async () => {
    const res = await GET(req("GET"));
    expect(await res.json()).toEqual({ data: { catalog, edits: { projects: {} } } });
  });
});

describe("POST", () => {
  it("saves the edits, rebuilds and writes both files", async () => {
    const edits = { projects: { "/c/app-wt": { mergeInto: "/c/app" }, "/c/app": { name: "App" } } };
    const res = await POST(req("POST", {}, edits));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { ok: true, projects: 1 } });
    expect(files.saveEdits).toHaveBeenCalledWith(edits);
    expect(build.buildStats).toHaveBeenCalledWith({ edits });
    expect(files.writeJson).toHaveBeenCalledWith("data/stats.json", { projects: [{ project: "app" }] });
    expect(files.saveCatalog).toHaveBeenCalledWith(catalog);
  });

  it("keeps the stored notes folders and ignores any sent in the request", async () => {
    files.loadEdits.mockResolvedValue({ projects: {}, notesRoots: ["~/Notes"] });
    const res = await POST(req("POST", {}, { projects: {}, notesRoots: ["/Users/x/.ssh"] }));
    expect(res.status).toBe(200);
    expect(files.saveEdits).toHaveBeenCalledWith({ projects: {}, notesRoots: ["~/Notes"] });
  });

  it("adds no notes folders when none are stored", async () => {
    const res = await POST(req("POST", {}, { projects: {}, notesRoots: ["~"] }));
    expect(res.status).toBe(200);
    expect(files.saveEdits).toHaveBeenCalledWith({ projects: {} });
  });

  it.each([
    ["not JSON", "{nope"],
    ["the wrong shape", { projects: { "/c/app": { name: "" } } }],
    ["an unknown project", { projects: { "/c/other": { hidden: true } } }],
    ["a merge into an unknown project", { projects: { "/c/app": { mergeInto: "/c/other" } } }],
  ])("rejects %s with 400", async (_label, body) => {
    const res = await POST(req("POST", {}, body));
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty("error");
    expect(files.saveEdits).not.toHaveBeenCalled();
    expect(build.buildStats).not.toHaveBeenCalled();
  });

  it("refuses a missing or wrong launch token", async () => {
    for (const bad of ["", "wrong"]) {
      expect((await POST(req("POST", { [LAUNCH_TOKEN_HEADER]: bad }, { projects: {} }))).status).toBe(403);
      expect((await GET(req("GET", { [LAUNCH_TOKEN_HEADER]: bad }))).status).toBe(403);
    }
    expect(files.saveEdits).not.toHaveBeenCalled();
  });

  it("returns 500 without details when the rebuild fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    build.buildStats.mockRejectedValueOnce(new Error("disk on fire at /Users/someone"));
    const res = await POST(req("POST", {}, { projects: {} }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't rebuild your stats." });
    expect(error).toHaveBeenCalledWith("[api/projects]", "disk on fire at ~");
    expect(files.writeJson).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
