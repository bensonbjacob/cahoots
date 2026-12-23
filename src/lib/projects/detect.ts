import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Where a session's working directory belongs. null means "Outside a project" (NO_PROJECT). */
export interface Detection {
  /** Absolute path of the project folder. */
  id: string;
  git: boolean;
  exists: boolean;
}

export interface DetectDeps {
  home: string;
  /** Absolute notes folders (`notesRoots` in data/projects.json): `<root>/<X>/...` is notes project X. */
  notesRoots?: readonly string[];
  isDir(dir: string): boolean;
  /** Entry names in dir; [] if unreadable. */
  list(dir: string): string[];
  exists(p: string): boolean;
  /** `git rev-parse --path-format=absolute --git-common-dir`, or null outside a repo. */
  gitCommonDir(dir: string): string | null;
  /** `git rev-parse --show-toplevel`, or null. */
  gitTopLevel(dir: string): string | null;
}

const MARKER_FILES = new Set([
  "CLAUDE.md",
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "Gemfile",
  "pom.xml",
  "build.gradle",
  "Package.swift",
  "composer.json",
  "mix.exs",
  "deno.json",
]);

/** Folders directly under home that hold projects rather than being one (compared lowercased). */
const HOME_CONTAINERS = new Set(
  ["Desktop", "Documents", "Downloads", "Developer", "Projects", "code", "src", "repos", "Vaults", "Notes"].map((s) =>
    s.toLowerCase(),
  ),
);

function gitLine(dir: string, args: string[]): string | null {
  try {
    const out = execFileSync("git", ["-C", dir, "rev-parse", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, LC_ALL: "C" },
    }).trim();
    return out ? path.resolve(dir, out) : null;
  } catch {
    return null;
  }
}

export const realDeps = (): DetectDeps => ({
  home: os.homedir(),
  isDir: (dir) => {
    try {
      return statSync(dir).isDirectory();
    } catch {
      return false;
    }
  },
  list: (dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
  exists: (p) => existsSync(p),
  gitCommonDir: (dir) => gitLine(dir, ["--path-format=absolute", "--git-common-dir"]),
  gitTopLevel: (dir) => gitLine(dir, ["--show-toplevel"]),
});

/**
 * Detector for session working directories, cached per cwd. In order:
 *
 * 1. Notes: `<notes root>/<X>/...` is project X for each configured notes root. A notes root and
 *    the folders above it (up to home) are containers, and a git repo holding a notes root is
 *    never a project itself. buildStats folds X into a detected project with the same name.
 * 2. Inside a git repo: the main repo root, so worktrees count as their repo. A repo at home
 *    (dotfiles) doesn't count.
 * 3. The nearest folder from cwd upwards holding a project marker (CLAUDE.md, package.json, ...),
 *    stopping at home or a container.
 * 4. The folder itself, unless it is a container: home, filesystem root, a hidden folder, a
 *    known holder directly under home (Developer, Documents, ...), an Obsidian vault root
 *    (holds `.obsidian`) or any folder directly holding 2+ git repos.
 *
 * A folder that no longer exists drops a trailing `.claude/worktrees/<x>` or `worktrees/<x>` and
 * resolves the parent; otherwise it belongs to the git repo of its nearest existing ancestor, else
 * it is its own (exists: false) project.
 */
export function createDetector(deps: DetectDeps = realDeps()): (cwd: string) => Detection | null {
  const home = path.resolve(deps.home);
  const cache = new Map<string, Detection | null>();
  const containers = new Map<string, boolean>();

  const isRoot = (dir: string) => path.dirname(dir) === dir;

  const notesRoots = (deps.notesRoots ?? []).map((r) => path.resolve(r));
  /** Each notes root and its ancestors below home: they hold notes projects rather than being one. */
  const notesHolders = new Set<string>();
  for (const root of notesRoots) {
    for (let cur = root; cur !== home && !isRoot(cur); cur = path.dirname(cur)) notesHolders.add(cur);
  }

  const isVaultContainer = (dir: string) => notesHolders.has(dir);

  const nameContainer = (dir: string) =>
    dir === home ||
    isRoot(dir) ||
    path.basename(dir).startsWith(".") ||
    (path.dirname(dir) === home && HOME_CONTAINERS.has(path.basename(dir).toLowerCase())) ||
    isVaultContainer(dir);

  const isContainer = (dir: string): boolean => {
    if (nameContainer(dir)) return true;
    let hit = containers.get(dir);
    if (hit === undefined) {
      let repos = 0;
      for (const name of deps.list(dir)) {
        if (!name.startsWith(".") && deps.exists(path.join(dir, name, ".git")) && ++repos >= 2) break;
      }
      // An Obsidian vault root holds notes, not a project.
      hit = repos >= 2 || deps.exists(path.join(dir, ".obsidian"));
      containers.set(dir, hit);
    }
    return hit;
  };

  const gitRoot = (dir: string): string | null => {
    const common = deps.gitCommonDir(dir);
    if (!common) return null;
    const root = path.basename(common) === ".git" ? path.dirname(common) : deps.gitTopLevel(dir);
    const top = root && path.resolve(root);
    return top && top !== home && !notesHolders.has(top) ? top : null;
  };

  const hasMarker = (dir: string) =>
    deps.list(dir).some((name) => MARKER_FILES.has(name) || name.endsWith(".xcodeproj"));

  const vaultProject = (dir: string): Detection | null | undefined => {
    for (const root of notesRoots) {
      if (!dir.startsWith(root + path.sep)) continue;
      const first = dir.slice(root.length + 1).split(path.sep).filter(Boolean)[0];
      if (!first) continue;
      const id = path.join(root, first);
      return { id, git: false, exists: deps.isDir(id) };
    }
    return undefined;
  };

  const detectExisting = (dir: string): Detection | null => {
    const repo = gitRoot(dir);
    if (repo) return { id: repo, git: true, exists: true };
    for (let cur = dir; !nameContainer(cur) && !isContainer(cur); cur = path.dirname(cur)) {
      if (hasMarker(cur)) return { id: cur, git: false, exists: true };
    }
    return isContainer(dir) ? null : { id: dir, git: false, exists: true };
  };

  const detectMissing = (dir: string): Detection | null => {
    const worktree = /^(.*?)[\\/](?:\.claude[\\/])?worktrees[\\/][^\\/]+(?:[\\/].*)?$/.exec(dir);
    if (worktree && worktree[1]) return detect(worktree[1]);
    let ancestor = path.dirname(dir);
    while (!isRoot(ancestor) && !deps.isDir(ancestor)) ancestor = path.dirname(ancestor);
    if (ancestor !== home && !isRoot(ancestor)) {
      const repo = gitRoot(ancestor);
      if (repo) return { id: repo, git: true, exists: true };
    }
    return nameContainer(dir) ? null : { id: dir, git: false, exists: false };
  };

  const detect = (cwd: string): Detection | null => {
    if (!cwd) return null;
    const dir = path.resolve(cwd);
    if (cache.has(dir)) return cache.get(dir)!;
    let found: Detection | null;
    if (dir === home || isRoot(dir) || isVaultContainer(dir)) found = null;
    else {
      const vault = vaultProject(dir);
      if (vault !== undefined) found = vault;
      else found = deps.isDir(dir) ? detectExisting(dir) : detectMissing(dir);
    }
    cache.set(dir, found);
    return found;
  };

  return detect;
}

/** True for a notes project id: a folder directly inside one of the notes roots. */
export function isVaultProject(id: string, notesRoots: readonly string[]): boolean {
  const parent = path.dirname(path.resolve(id));
  return notesRoots.some((r) => path.resolve(r) === parent);
}

/** `notesRoots` from data/projects.json as absolute paths (`~` is home). Absent means none. */
export function resolveNotesRoots(roots: readonly string[] | undefined, home = os.homedir()): string[] {
  return (roots ?? []).map((r) => (r === "~" || r.startsWith("~/") ? path.join(home, r.slice(1)) : path.resolve(r)));
}
