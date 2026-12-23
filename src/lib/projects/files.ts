import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { CATALOG_PATH, type DetectedProject, EDITS_PATH, type ProjectEdits, parseEdits } from "./catalog";

// Paths resolve from the repo root (cwd), like data/stats.json.

async function readJson(rel: string, root: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path.join(root, rel), "utf8"));
  } catch {
    return undefined;
  }
}

/** Atomic: write a temp file, then rename over the old one. */
export async function writeJson(rel: string, value: unknown, root = process.cwd()): Promise<void> {
  const file = path.join(root, rel);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  await rename(tmp, file);
}

/** Missing or unreadable gives no edits. */
export async function loadEdits(root = process.cwd()): Promise<ProjectEdits> {
  return parseEdits(await readJson(EDITS_PATH, root));
}

export async function saveEdits(edits: ProjectEdits, root = process.cwd()): Promise<void> {
  await writeJson(EDITS_PATH, edits, root);
}

/** Missing or unreadable gives an empty catalog (the montage then shows names as stored). */
export async function loadCatalog(root = process.cwd()): Promise<DetectedProject[]> {
  const raw = await readJson(CATALOG_PATH, root);
  return Array.isArray(raw) ? (raw as DetectedProject[]) : [];
}

export async function saveCatalog(catalog: DetectedProject[], root = process.cwd()): Promise<void> {
  await writeJson(CATALOG_PATH, catalog, root);
}
