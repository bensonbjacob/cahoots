import { describe, expect, it } from "vitest";
import { buildTimeline, DEFAULT_DURATIONS, slideSteps, totalMs } from "./timeline";

describe("buildTimeline", () => {
  it("holds stat and story cards for their own times with a slide between each pair", () => {
    const t = buildTimeline([false, true, false]);
    expect(t.map((s) => s.kind)).toEqual(["hold", "slide", "hold", "slide", "hold"]);
    expect(t[0]).toEqual({ kind: "hold", card: 0, ms: DEFAULT_DURATIONS.stat });
    expect(t[2]).toEqual({ kind: "hold", card: 1, ms: DEFAULT_DURATIONS.story });
    expect(t[1]).toEqual({ kind: "slide", from: 0, to: 1, ms: DEFAULT_DURATIONS.slide });
    expect(totalMs(t)).toBe(2500 + 400 + 5000 + 400 + 2500);
  });

  it("is empty for no cards and a single hold for one", () => {
    expect(buildTimeline([])).toEqual([]);
    expect(buildTimeline([true])).toEqual([{ kind: "hold", card: 0, ms: 5000 }]);
  });
});

describe("slideSteps", () => {
  it("gives evenly spaced progress ending at 1", () => {
    expect(slideSteps(400, 10)).toEqual([0.25, 0.5, 0.75, 1]);
    expect(slideSteps(10, 12)).toEqual([1]);
  });
});
