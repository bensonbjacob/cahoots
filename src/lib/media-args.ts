import path from "node:path";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** make-media drives a real browser and saves files; it only talks to this computer's dev server. */
export function checkBase(base: string): string | null {
  try {
    const u = new URL(base);
    if ((u.protocol === "http:" || u.protocol === "https:") && LOOPBACK.has(u.hostname)) return null;
  } catch {
    // fall through
  }
  return `--base must be localhost, 127.0.0.1 or [::1], got ${base}`;
}

/** Exported media must never land inside the repo, where it could be committed. */
export function checkOut(out: string, repoRoot: string): string | null {
  const rel = path.relative(path.resolve(repoRoot), path.resolve(out));
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return `--out must be outside the repo, got ${out}`;
  return null;
}
