import { describe, expect, it } from "vitest";
import { CODENAMES, codenamesFor } from "./codenames";

describe("codenamesFor", () => {
  it("has at least 60 distinct single words", () => {
    expect(CODENAMES.length).toBeGreaterThanOrEqual(60);
    expect(new Set(CODENAMES).size).toBe(CODENAMES.length);
    for (const w of CODENAMES) expect(w).toMatch(/^[A-Z][a-z]+$/);
  });

  it("is stable: same project, same codename, whatever the input order", () => {
    const a = codenamesFor(["Nightjar", "LanternFish", "Cahoots"]);
    const b = codenamesFor(["Cahoots", "Nightjar", "LanternFish"]);
    expect(a.get("Nightjar")).toBe(b.get("Nightjar"));
    expect(a.get("Nightjar")).toMatch(/^Project [A-Z][a-z]+$/);
  });

  it("never gives two projects in one montage the same codename, even past the word list", () => {
    const many = Array.from({ length: CODENAMES.length + 15 }, (_, i) => `repo-${i}`);
    const names = [...codenamesFor(many).values()];
    expect(new Set(names).size).toBe(many.length);
  });
});
