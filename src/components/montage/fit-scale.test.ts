import { describe, expect, it } from "vitest";
import { fitScale, scaleSteps } from "./fit-scale";

/** The search FitText and FitBlock used before: step down 0.05 at a time until it fits. */
function linear(overflowsAt: (s: number) => boolean, floor: number): number {
  let scale = 1;
  while (overflowsAt(scale) && scale > floor) scale = Math.max(floor, Math.round((scale - 0.05) * 100) / 100);
  return scale;
}

/** Content `natural` units big in a `box`-unit box, scaled the way the CSS scales it. */
function box(natural: number, size: number) {
  let current = 1;
  let measures = 0;
  return {
    apply: (s: number) => {
      current = s;
    },
    overflows: () => {
      measures++;
      return Math.round(natural * current) > size + 1;
    },
    at: (s: number) => Math.round(natural * s) > size + 1,
    get current() {
      return current;
    },
    get measures() {
      return measures;
    },
  };
}

describe("scaleSteps", () => {
  it("runs from 1 down to the floor in 0.05 steps, ending exactly on the floor", () => {
    expect(scaleSteps(0.5)).toEqual([1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5]);
    expect(scaleSteps(0.72)).toEqual([1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.72]);
    expect(scaleSteps(1)).toEqual([1]);
  });
});

describe("fitScale", () => {
  const floors = [0.5, 0.7, 0.72, 0.05, 1];
  const naturals = [100, 300, 399, 400, 401, 405, 500, 571, 666, 750, 799, 800, 801, 1000, 5000];

  it.each(floors)("picks the same scale as the old step-down search (floor %s)", (floor) => {
    for (const natural of naturals) {
      const b = box(natural, 400);
      const got = fitScale(b.apply, b.overflows, floor);
      expect(got.scale, `natural ${natural}`).toBe(linear(b.at, floor));
      expect(b.current, "the chosen scale is the one left applied").toBe(got.scale);
      expect(got.overflows).toBe(b.at(got.scale));
    }
  });

  it("measures once when the content already fits", () => {
    const b = box(300, 400);
    expect(fitScale(b.apply, b.overflows, 0.5)).toEqual({ scale: 1, overflows: false });
    expect(b.measures).toBe(1);
  });

  it("measures at most six times over the eleven steps, not eleven", () => {
    for (const natural of naturals) {
      const b = box(natural, 400);
      fitScale(b.apply, b.overflows, 0.5);
      expect(b.measures, `natural ${natural}`).toBeLessThanOrEqual(6);
    }
  });

  it("stops at the floor and reports that it still overflows", () => {
    const b = box(5000, 400);
    expect(fitScale(b.apply, b.overflows, 0.5)).toEqual({ scale: 0.5, overflows: true });
    expect(b.current).toBe(0.5);
  });
});
