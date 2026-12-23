import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CARD_SPECS } from "@/lib/rag/card";
import { ART_IDS, CardArt } from "./art";

describe("CardArt", () => {
  it("draws every card that the design gives a drawing, hidden from screen readers", () => {
    for (const id of ART_IDS) {
      const svg = renderToStaticMarkup(<CardArt id={id} />);
      expect(svg, id).toMatch(/^<svg[^>]*aria-hidden="true"/);
    }
  });

  it("covers every AI kind and the stats cards with a drawing", () => {
    for (const spec of CARD_SPECS) expect(ART_IDS, spec.kind).toContain(`story-${spec.kind}`);
    for (const id of ["intro", "busiest-day", "latest-night", "longest-session", "tools", "outro"]) expect(ART_IDS).toContain(id);
  });

  it("renders nothing for cards whose picture is their data, or for unknown kinds", () => {
    for (const id of ["totals", "projects", "streak", "story-busiest_week"]) {
      expect(renderToStaticMarkup(<CardArt id={id} />), id).toBe("");
    }
  });

  it("draws in the card's palette, not hard-coded colors (the Parcel's fixed fills are the one exception)", () => {
    for (const id of ART_IDS.filter((id) => id !== "intro" && id !== "outro")) {
      const svg = renderToStaticMarkup(<CardArt id={id} />);
      const paints = [...svg.matchAll(/\b(?:fill|stroke)="([^"]*)"/g)].map((m) => m[1]);
      for (const paint of paints) expect(paint, id).toMatch(/^(none|currentColor|var\(--(bg|fg|accent)\))$/);
    }
  });

  it("keeps the Parcel's outlines in the palette even though its fills are fixed", () => {
    for (const id of ["intro", "outro"]) {
      const svg = renderToStaticMarkup(<CardArt id={id} />);
      const strokes = [...svg.matchAll(/\bstroke="([^"]*)"/g)].map((m) => m[1]);
      for (const stroke of strokes) expect(stroke, id).toMatch(/^(none|currentColor|var\(--(bg|fg|accent)\))$/);
    }
  });

  it("pins story drawings to the top-right corner, so a shrunk drawing stays where the full-size one was", () => {
    for (const id of ART_IDS.filter((id) => id.startsWith("story-"))) {
      expect(renderToStaticMarkup(<CardArt id={id} />), id).toMatch(/preserveAspectRatio="xMaxYMin meet"/);
    }
  });

  it("has no stray whitespace in its class names", () => {
    for (const id of ART_IDS) {
      const cls = renderToStaticMarkup(<CardArt id={id} />).match(/class="([^"]*)"/)?.[1] ?? "";
      expect(cls, id).toBe(cls.trim());
      expect(cls, id).not.toMatch(/\s{2}/);
    }
  });
});
