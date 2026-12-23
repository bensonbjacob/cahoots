"use client";

import { type ReactNode, useLayoutEffect, useRef } from "react";
import { fitScale } from "./fit-scale";

/**
 * A card layout box whose text shrinks until it fits vertically: AI story copy varies in length,
 * and the footer must stay clear. Sets --story-fit on itself; the CSS scales font sizes by it.
 * At the floor the content may still overflow (the audit reports it).
 */
export function FitBlock({ children, className, min = 0.7 }: { children: ReactNode; className: string; min?: number }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      fitScale(
        (scale) => el.style.setProperty("--story-fit", String(scale)),
        () => el.scrollHeight > el.clientHeight + 1,
        min,
      );
    };
    fit();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    ro?.observe(el);
    void document.fonts?.ready.then(fit);
    return () => ro?.disconnect();
  }, [children, min]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
