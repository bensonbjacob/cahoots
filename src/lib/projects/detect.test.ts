import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDetector, type DetectDeps, isVaultProject } from "./detect";

/** Fake filesystem: dirs and files by absolute path; repos maps a worktree root to its common dir. */
function fake(opts: { dirs: string[]; files?: string[]; repos?: Record<string, string>; notesRoots?: string[] }): DetectDeps {
  const dirs = new Set<string>();
  for (const d of opts.dirs) for (let cur = d; cur !== "/"; cur = path.dirname(cur)) dirs.add(cur);
  dirs.add("/");
  const files = new Set(opts.files ?? []);
  for (const f of files) for (let cur = path.dirname(f); cur !== "/"; cur = path.dirname(cur)) dirs.add(cur);
  const repos = opts.repos ?? {};
  const repoFor = (dir: string) =>
    Object.keys(repos)
      .filter((r) => dir === r || dir.startsWith(r + "/"))
      .sort((a, b) => b.length - a.length)[0];
  return {
    home: "/h",
    notesRoots: opts.notesRoots,
    isDir: (d) => dirs.has(d),
    exists: (p) => dirs.has(p) || files.has(p),
    list: (d) =>
      [...dirs, ...files].filter((p) => p !== d && path.dirname(p) === d).map((p) => path.basename(p)),
    gitCommonDir: (d) => {
      const r = repoFor(d);
      return r ? repos[r] : null;
    },
    gitTopLevel: (d) => repoFor(d) ?? null,
  };
}

const world = () =>
  fake({
    dirs: [
      "/h/Developer/app/src/lib",
      "/h/Developer/app/.claude/worktrees/wt/src",
      "/h/Developer/app-feature",
      "/h/Developer/loose/notes",
      "/h/Developer/ios/Sources",
      "/h/work/site/src/components",
      "/h/work/plain/stuff",
      "/h/stuff/a",
      "/h/stuff/b",
      "/h/srv/app.git",
      "/h/srv/checkout/sub",
      "/h/.claude/skills",
      "/h/Documents/Taxes",
      "/h/Vault/Apps/LanternFish/Session Notes",
      "/h/Vault/Daily Notes",
    ],
    files: [
      "/h/Developer/app/.git",
      "/h/Developer/app-feature/.git",
      "/h/Developer/CLAUDE.md",
      "/h/Developer/ios/Thing.xcodeproj",
      "/h/work/site/package.json",
      "/h/stuff/a/.git",
      "/h/stuff/b/.git",
      "/h/Vault/.obsidian",
    ],
    notesRoots: ["/h/Vault/Apps"],
    repos: {
      "/h/Developer/app": "/h/Developer/app/.git",
      "/h/Developer/app/.claude/worktrees/wt": "/h/Developer/app/.git",
      "/h/Developer/app-feature": "/h/Developer/app/.git",
      "/h/stuff/a": "/h/stuff/a/.git",
      "/h/stuff/b": "/h/stuff/b/.git",
      "/h/srv/checkout": "/h/srv/app.git",
    },
  });

describe("createDetector", () => {
  const detect = createDetector(world());

  it("uses the main repo root for repos, subfolders and worktrees", () => {
    const app = { id: "/h/Developer/app", git: true, exists: true };
    expect(detect("/h/Developer/app")).toEqual(app);
    expect(detect("/h/Developer/app/src/lib/")).toEqual(app);
    expect(detect("/h/Developer/app/.claude/worktrees/wt/src")).toEqual(app);
    expect(detect("/h/Developer/app-feature")).toEqual(app);
  });

  it("falls back to the top level when the common dir isn't a .git folder", () => {
    expect(detect("/h/srv/checkout/sub")).toEqual({ id: "/h/srv/checkout", git: true, exists: true });
  });

  it("uses the nearest marker folder outside git", () => {
    expect(detect("/h/work/site/src/components")).toEqual({ id: "/h/work/site", git: false, exists: true });
    expect(detect("/h/Developer/ios/Sources")).toEqual({ id: "/h/Developer/ios", git: false, exists: true });
  });

  it("ignores markers in containers and uses the folder itself", () => {
    expect(detect("/h/Developer/loose/notes")?.id).toBe("/h/Developer/loose/notes");
    expect(detect("/h/work/plain/stuff")?.id).toBe("/h/work/plain/stuff");
  });

  it("returns null for home, root, hidden folders and containers", () => {
    for (const cwd of ["/h", "/", "/h/.claude", "/h/Developer", "/h/Documents", "/h/stuff", "/h/Vault", "/h/Vault/Apps", ""]) {
      expect(detect(cwd), cwd).toBeNull();
    }
    expect(detect("/h/Documents/Taxes")?.id).toBe("/h/Documents/Taxes");
  });

  it("maps folders in a notes root to the notes project folder", () => {
    expect(detect("/h/Vault/Apps/LanternFish/Session Notes")).toEqual({
      id: "/h/Vault/Apps/LanternFish",
      git: false,
      exists: true,
    });
    expect(detect("/h/Vault/Daily Notes")?.id).toBe("/h/Vault/Daily Notes");
  });

  it("never makes an Obsidian vault root a project", () => {
    const deps = fake({ dirs: ["/h/Books/Reading"], files: ["/h/Books/.obsidian"] });
    expect(createDetector(deps)("/h/Books")).toBeNull();
    expect(createDetector(deps)("/h/Books/Reading")?.id).toBe("/h/Books/Reading");
  });

  it("resolves folders that no longer exist", () => {
    const app = { id: "/h/Developer/app", git: true, exists: true };
    expect(detect("/h/Developer/app/.claude/worktrees/gone/src")).toEqual(app);
    expect(detect("/h/Developer/app/deleted/dir")).toEqual(app);
    expect(detect("/h/Developer/old-thing")).toEqual({ id: "/h/Developer/old-thing", git: false, exists: false });
    expect(detect("/h/Developer/loose/worktrees/x")?.id).toBe("/h/Developer/loose");
    expect(detect("/h/.cache")).toBeNull();
    expect(detect("/h/Desktop")).toBeNull();
  });

  it("caches per cwd", () => {
    const deps = world();
    const spy = vi.spyOn(deps, "gitCommonDir");
    const d = createDetector(deps);
    d("/h/Developer/app/src");
    d("/h/Developer/app/src");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("doesn't treat a dotfiles repo at home as a project", () => {
    const deps = fake({ dirs: ["/h/misc/thing"], repos: { "/h": "/h/.git" } });
    expect(createDetector(deps)("/h/misc/thing")).toEqual({ id: "/h/misc/thing", git: false, exists: true });
  });
});

describe("isVaultProject", () => {
  it("matches only folders directly inside a notes root", () => {
    expect(isVaultProject("/h/Vault/Apps/LanternFish", ["/h/Vault/Apps"])).toBe(true);
    expect(isVaultProject("/h/Vault/Apps", ["/h/Vault/Apps"])).toBe(false);
    expect(isVaultProject("/h/Vault/Apps/LanternFish/x", ["/h/Vault/Apps"])).toBe(false);
    expect(isVaultProject("/h/Developer/lanternfish", ["/h/Vault/Apps"])).toBe(false);
  });
});

describe("createDetector with real git", () => {
  let root: string;
  const git = (cwd: string, args: string[]) =>
    execFileSync("git", args, {
      cwd,
      stdio: "ignore",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.invalid",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.invalid",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });

  beforeAll(() => {
    root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "cahoots-detect-")));
    const main = path.join(root, "main");
    mkdirSync(path.join(main, "src"), { recursive: true });
    writeFileSync(path.join(main, "src", "a.txt"), "a");
    git(main, ["init", "-q"]);
    git(main, ["add", "."]);
    git(main, ["commit", "-q", "-m", "init"]);
    git(main, ["worktree", "add", "-q", path.join(root, "main-wt")]);
    git(main, ["worktree", "add", "-q", path.join(main, ".claude", "worktrees", "x")]);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("folds worktrees into the main repo", () => {
    const detect = createDetector();
    const main = { id: path.join(root, "main"), git: true, exists: true };
    expect(detect(path.join(root, "main", "src"))).toEqual(main);
    expect(detect(path.join(root, "main-wt", "src"))).toEqual(main);
    expect(detect(path.join(root, "main", ".claude", "worktrees", "x"))).toEqual(main);
  });
});
