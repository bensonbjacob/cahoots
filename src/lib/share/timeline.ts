export type Segment = { kind: "hold"; card: number; ms: number } | { kind: "slide"; from: number; to: number; ms: number };

export interface Durations {
  stat: number;
  story: number;
  slide: number;
}

/** Stat cards are read at a glance; AI story cards have a paragraph to read. */
export const DEFAULT_DURATIONS: Durations = { stat: 2500, story: 5000, slide: 400 };
/** First fallback when a GIF comes out over the size target. */
export const SHORT_DURATIONS: Durations = { stat: 1500, story: 3000, slide: 400 };

export function buildTimeline(isStory: boolean[], d: Durations = DEFAULT_DURATIONS): Segment[] {
  const out: Segment[] = [];
  isStory.forEach((story, i) => {
    if (i > 0) out.push({ kind: "slide", from: i - 1, to: i, ms: d.slide });
    out.push({ kind: "hold", card: i, ms: story ? d.story : d.stat });
  });
  return out;
}

export const totalMs = (segments: Segment[]) => segments.reduce((n, s) => n + s.ms, 0);

/** Progress values for a slide's frames, evenly spaced and ending exactly at 1. */
export function slideSteps(ms: number, fps: number): number[] {
  const n = Math.max(1, Math.round((ms * fps) / 1000));
  return Array.from({ length: n }, (_, k) => (k + 1) / n);
}
