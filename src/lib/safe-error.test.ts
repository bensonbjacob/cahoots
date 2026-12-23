import { describe, expect, it } from "vitest";
import { safeError } from "./safe-error";

describe("safeError", () => {
  it("collapses home folders and drops the stack", () => {
    const out = safeError(new Error("ENOENT /Users/someone/Developer/x/data/stats.json"));
    expect(out).toBe("ENOENT ~/Developer/x/data/stats.json");
  });
  it("redacts secrets and handles non-errors", () => {
    expect(safeError("mail me at a.person@example.com")).not.toContain("a.person@example.com");
    expect(safeError(42)).toBe("42");
  });
});
