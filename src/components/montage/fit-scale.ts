const STEP = 0.05;

/** The scales tried, largest first: 1, 0.95, … down to the floor, ending exactly on it. */
export function scaleSteps(floor: number): number[] {
  const steps = [1];
  let s = 1;
  while (s > floor) {
    s = Math.max(floor, Math.round((s - STEP) * 100) / 100);
    steps.push(s);
  }
  return steps;
}

/**
 * The largest step at which the content stops overflowing, found by bisection. Each measurement
 * forces a layout, so this takes at most about six instead of one per step. Assumes a smaller
 * scale never overflows more than a larger one. Leaves the chosen scale applied.
 */
export function fitScale(apply: (scale: number) => void, overflows: () => boolean, floor: number): { scale: number; overflows: boolean } {
  const steps = scaleSteps(floor);
  const overflowsAt = (i: number) => {
    apply(steps[i]);
    return overflows();
  };
  if (!overflowsAt(0)) return { scale: 1, overflows: false };
  const last = steps.length - 1;
  if (last === 0 || overflowsAt(last)) return { scale: steps[last], overflows: true };
  // steps[lo] overflows, steps[hi] fits.
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (overflowsAt(mid)) lo = mid;
    else hi = mid;
  }
  apply(steps[hi]);
  return { scale: steps[hi], overflows: false };
}
