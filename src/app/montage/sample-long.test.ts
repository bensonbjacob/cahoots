import { describe, expect, it } from "vitest";
import { BODY_MAX_WORDS, CARD_SPECS } from "@/lib/rag/card";
import { longSampleStats, longSampleStoryCards } from "./sample-long";

const words = (s: string) => s.trim().split(/\s+/);

describe("long sample (overflow audit worst case)", () => {
  it("has a story card for every card kind", () => {
    expect(longSampleStoryCards.map((c) => c.kind).sort()).toEqual(CARD_SPECS.map((s) => s.kind).sort());
  });

  it("uses 8-word titles and bodies at the word cap, of long words", () => {
    for (const c of longSampleStoryCards) {
      expect(words(c.title), c.kind).toHaveLength(8);
      expect(words(c.body), c.kind).toHaveLength(BODY_MAX_WORDS);
      const letters = words(c.body).join("").length;
      expect(letters / BODY_MAX_WORDS, c.kind).toBeGreaterThan(7);
    }
  });

  it("leads with the long project and tool names", () => {
    expect(longSampleStats.projects[0].project).toBe("CopperlineWithAVeryLongProjectName");
    expect(longSampleStats.topTools[0].name).toBe("mcp__claude-in-chrome__browser_batch");
  });
});
