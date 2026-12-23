import { safeError } from "@/lib/safe-error";
import { EditsSchema, type ProjectEdits } from "@/lib/projects/catalog";
import { loadCatalog, loadEdits, saveCatalog, saveEdits, writeJson } from "@/lib/projects/files";
import { buildStats } from "@/lib/stats/build";
import { isLocal } from "@/lib/local-request";
import { checkLaunchToken } from "@/lib/security/launch-token";

// No `runtime`/`dynamic` exports: cacheComponents is on, which rejects them. Reading the request
// headers already makes both handlers run per request.

const STATS_FILE = "data/stats.json";
const forbidden = () => Response.json({ error: "Only this computer can change your projects." }, { status: 403 });
const invalid = (error: string) => Response.json({ error }, { status: 400 });
const failed = (err: unknown) => {
  console.error("[api/projects]", safeError(err));
  return Response.json({ error: "Couldn't rebuild your stats." }, { status: 500 });
};

/** Rebuilds take seconds; run them one at a time so the last save wins. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
}

export async function GET(req: Request) {
  if (!isLocal(req) || !checkLaunchToken(req)) return forbidden();
  try {
    const [catalog, edits] = await Promise.all([loadCatalog(), loadEdits()]);
    return Response.json({ data: { catalog, edits } });
  } catch (err) {
    return failed(err);
  }
}

export async function POST(req: Request) {
  if (!isLocal(req, { requireOrigin: true }) || !checkLaunchToken(req)) return forbidden();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return invalid("Send the project edits as JSON.");
  }
  const parsed = EditsSchema.safeParse(body);
  if (!parsed.success) return invalid("Those project edits aren't valid.");
  // Notes folders are read and embedded by ingest, so the browser can't change them: only data/projects.json can.
  const sent: ProjectEdits = { projects: parsed.data.projects };
  try {
    const { notesRoots } = await loadEdits();
    const edits: ProjectEdits = notesRoots ? { ...sent, notesRoots } : sent;
    const known = new Set((await loadCatalog()).map((p) => p.id));
    for (const [id, edit] of Object.entries(edits.projects)) {
      if (!known.has(id)) return invalid("One of those projects wasn’t found. Reopen Projects and try again.");
      if (edit.mergeInto !== undefined && !known.has(edit.mergeInto)) {
        return invalid("A project is merged into one that wasn’t found. Reopen Projects and try again.");
      }
    }
    return await serial(async () => {
      await saveEdits(edits);
      const { stats, catalog } = await buildStats({ edits });
      await writeJson(STATS_FILE, stats);
      await saveCatalog(catalog);
      return Response.json({ data: { ok: true, projects: stats.projects.length } });
    });
  } catch (err) {
    return failed(err);
  }
}
