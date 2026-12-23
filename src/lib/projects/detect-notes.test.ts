import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDetector, type DetectDeps, isVaultProject, resolveNotesRoots } from "./detect";

function fake(dirs: string[], repos: Record<string, string>, notesRoots: string[]): DetectDeps {
  const all = new Set<string>(["/"]);
  for (const d of dirs) for (let cur = d; cur !== "/"; cur = path.dirname(cur)) all.add(cur);
  const repoFor = (dir: string) =>
    Object.keys(repos)
      .filter((r) => dir === r || dir.startsWith(r + "/"))
      .sort((a, b) => b.length - a.length)[0];
  return {
    home: "/h",
    notesRoots,
    isDir: (d) => all.has(d),
    exists: (p) => all.has(p),
    list: (d) => [...all].filter((p) => p !== d && path.dirname(p) === d).map((p) => path.basename(p)),
    gitCommonDir: (d) => {
      const r = repoFor(d);
      return r ? repos[r] : null;
    },
    gitTopLevel: (d) => repoFor(d) ?? null,
  };
}

const detect = createDetector(
  fake(
    ["/h/Journal/Apps/Lanternfish/Plan", "/h/Journal/Garden", "/h/Developer/lanternfish", "/h/Vault/Apps/Old"],
    { "/h/Journal": "/h/Journal/.git", "/h/Developer/lanternfish": "/h/Developer/lanternfish/.git" },
    ["/h/Journal/Apps", "/h/Vault/Apps"],
  ),
);

describe("sessions in notes roots", () => {
  it("treats <notes root>/<X> as notes project X, not a git project", () => {
    const want = { id: "/h/Journal/Apps/Lanternfish", git: false, exists: true };
    expect(detect("/h/Journal/Apps/Lanternfish")).toEqual(want);
    expect(detect("/h/Journal/Apps/Lanternfish/Plan")).toEqual(want);
  });

  it("is outside any project at a notes root and the folders above it", () => {
    expect(detect("/h/Journal")).toBeNull();
    expect(detect("/h/Journal/Apps")).toBeNull();
    expect(detect("/h/Vault")).toBeNull();
  });

  it("never reports a git repo holding a notes root as a git project", () => {
    expect(detect("/h/Journal/Garden")).toEqual({ id: "/h/Journal/Garden", git: false, exists: true });
    expect(detect("/h/Journal/Apps/Gone/x")).toEqual({ id: "/h/Journal/Apps/Gone", git: false, exists: false });
  });

  it("recognizes notes ids for folding", () => {
    const roots = ["/h/Journal/Apps", "/h/Vault/Apps"];
    expect(isVaultProject("/h/Journal/Apps/Lanternfish", roots)).toBe(true);
    expect(isVaultProject("/h/Journal/Apps", roots)).toBe(false);
    expect(isVaultProject("/h/Developer/lanternfish", roots)).toBe(false);
    expect(isVaultProject("/h/Vault/Apps/Old", roots)).toBe(true);
    expect(isVaultProject("/h/Vault/Apps/Old", [])).toBe(false);
    expect(detect("/h/Vault/Apps/Old")).toEqual({ id: "/h/Vault/Apps/Old", git: false, exists: true });
  });

  it("has no notes projects without notes roots", () => {
    const plain = createDetector(fake(["/h/Journal/Apps/Lanternfish/Plan"], {}, []));
    expect(plain("/h/Journal/Apps/Lanternfish/Plan")?.id).toBe("/h/Journal/Apps/Lanternfish/Plan");
  });

  it("expands ~ in configured roots", () => {
    expect(resolveNotesRoots(["~/Journal/Apps", "/abs/notes"], "/h")).toEqual(["/h/Journal/Apps", "/abs/notes"]);
    expect(resolveNotesRoots(undefined, "/h")).toEqual([]);
  });
});
