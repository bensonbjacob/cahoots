"use client";

import { Children, isValidElement, type ReactNode, useLayoutEffect, useRef } from "react";
import { fitScale } from "./fit-scale";

const STEP = 0.05;
const DEFAULT_MIN = 0.5;

/** The text a node renders: a stable effect key, unlike the `children` object which is new every render. */
function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : ""))
    .join("");
}

/** A floor of 0 or less would shrink the text to nothing; above 1 would grow it. */
const clampMin = (min: number) => (Number.isFinite(min) ? Math.min(1, Math.max(STEP, min)) : DEFAULT_MIN);

/**
 * A single-line headline that shrinks to fit its box: dates, times, names and counts that grow
 * with the data. The parent sets --size; this sets --fit. At the floor the text may wrap.
 */
export function FitText({ children, min = DEFAULT_MIN }: { children: ReactNode; min?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const text = textOf(children);
  const floor = clampMin(min);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      delete el.dataset.wrap;
      const { overflows } = fitScale(
        (scale) => el.style.setProperty("--fit", String(scale)),
        () => el.scrollWidth > el.clientWidth + 1,
        floor,
      );
      if (overflows) el.dataset.wrap = "true";
    };
    fit();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    ro?.observe(el);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) fit();
    });
    return () => {
      cancelled = true;
      ro?.disconnect();
    };
  }, [text, floor]);

  return (
    <span ref={ref} className="fit">
      {children}
    </span>
  );
}
