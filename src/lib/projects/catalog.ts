import { z } from "zod";

// Shared contract for "Projects for any setup": what was detected, what the user changed, and the
// folder-free name map the montage applies. Change with care.

/** The user's edits, keyed by project id (the project folder's absolute path). Local file only. */
export const EDITS_PATH = "data/projects.json";
/** Detected projects with folder paths. Local file only; never sent to a card, image or export. */
export const CATALOG_PATH = "data/catalog.json";

const EditSchema = z.object({
  /** Display name; absent means the folder name. */
  name: z.string().trim().min(1).max(60).optional(),
  /** Left out of the year entirely. */
  hidden: z.boolean().optional(),
  /** Id of the project this one is counted as. */
  mergeInto: z.string().min(1).optional(),
});

export const EditsSchema = z.object({
  projects: z.record(z.string(), EditSchema).default({}),
  /** Folders whose `<Project>/Session Notes/*.md` are read. Absent means none. */
  notesRoots: z.array(z.string()).optional(),
});

export type ProjectEdit = z.infer<typeof EditSchema>;
export type ProjectEdits = z.infer<typeof EditsSchema>;

export const EMPTY_EDITS: ProjectEdits = { projects: {} };

/** Never throws: anything unreadable gives no edits. */
export function parseEdits(raw: unknown): ProjectEdits {
  const parsed = EditsSchema.safeParse(raw);
  return parsed.success ? parsed.data : EMPTY_EDITS;
}

/** One project as detected, before edits. */
export interface DetectedProject {
  /** Absolute path of the project folder (git repo root, marker folder or session folder). */
  id: string;
  /** Last segment of id; the default display name. */
  folderName: string;
  sessions: number;
  commits: number;
  /** ISO timestamp of the latest message, or null. */
  lastActive: string | null;
  /** The folder is (or was) a git repo. */
  git: boolean;
  /** The folder still exists on disk. */
  exists: boolean;
}

/** What a detected project becomes once edits are applied. */
export interface ResolvedProject {
  /** Final display name (merged projects take their target's name). */
  name: string;
  hidden: boolean;
  /** Id this project counts as (itself unless merged). */
  target: string;
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The name each project's chunks are stored under: its folder name, except that when two folders
 * share one (ignoring case and punctuation) the first by id keeps it and the rest get " 2", " 3".
 * Ingest and the montage both use this, so hide and rename reach every stored project.
 */
export function storedNames(detected: readonly Pick<DetectedProject, "id" | "folderName">[]): Map<string, string> {
  const taken = new Set<string>();
  const out = new Map<string, string>();
  for (const d of [...detected].sort((a, b) => a.id.localeCompare(b.id))) {
    let name = d.folderName;
    for (let n = 2; taken.has(squash(name)); n++) name = `${d.folderName} ${n}`;
    taken.add(squash(name));
    out.set(d.id, name);
  }
  return out;
}

/**
 * Apply edits to the detected projects. A project with no name edit keeps its stored name. Merges follow chains; a cycle or a missing target is
 * ignored (the project stays itself). A project is hidden if it or its target is hidden.
 */
export function resolveProjects(detected: DetectedProject[], edits: ProjectEdits): Map<string, ResolvedProject> {
  const byId = new Map(detected.map((d) => [d.id, d]));
  const stored = storedNames(detected);
  const targetOf = (id: string): string => {
    const seen = new Set([id]);
    let cur = id;
    for (;;) {
      const next = edits.projects[cur]?.mergeInto;
      if (!next || !byId.has(next)) return cur;
      if (seen.has(next)) return id;
      seen.add(next);
      cur = next;
    }
  };
  const out = new Map<string, ResolvedProject>();
  for (const d of detected) {
    const target = targetOf(d.id);
    out.set(d.id, {
      name: edits.projects[target]?.name ?? stored.get(target)!,
      hidden: Boolean(edits.projects[d.id]?.hidden || edits.projects[target]?.hidden),
      target,
    });
  }
  return out;
}

/**
 * Folder-free view for the montage: every old spelling (stored names) mapped to the final
 * display name, and the old spellings of hidden projects. Safe to send to the page.
 */
export interface NameMap {
  /** Stored name -> final display name, only where they differ. */
  renames: { from: string; to: string }[];
  /** Stored names and display names of hidden projects. */
  hidden: string[];
  /** Final display name -> every stored name counted under it (for leak checks). */
  spellings: Record<string, string[]>;
}

export const EMPTY_NAME_MAP: NameMap = { renames: [], hidden: [], spellings: {} };

export function nameMapFor(detected: DetectedProject[], edits: ProjectEdits): NameMap {
  const resolved = resolveProjects(detected, edits);
  const stored = storedNames(detected);
  const renames: NameMap["renames"] = [];
  const hidden = new Set<string>();
  const spellings: Record<string, string[]> = {};
  for (const d of detected) {
    const r = resolved.get(d.id)!;
    const name = stored.get(d.id)!;
    if (r.hidden) {
      // The folder name too: if numbering shifts (a same-named folder appears later), chunks stored
      // under the old name stay hidden. That can hide a same-named visible project as well; never less.
      hidden.add(name);
      hidden.add(d.folderName);
      hidden.add(r.name);
      continue;
    }
    if (name !== r.name) renames.push({ from: name, to: r.name });
    const list = (spellings[r.name] ??= []);
    if (!list.includes(name)) list.push(name);
  }
  return { renames, hidden: [...hidden], spellings };
}
