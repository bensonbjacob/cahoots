import { describe, expect, it } from "vitest";
import { sampleStats } from "@/app/montage/sample-stats";
import { CARD_SPECS } from "@/lib/rag/card";
import { buildCards } from "./cards";
import { assignPalettes, contrast, PALETTES, paletteFor, paletteStyle, type PaletteKey } from "./palette";
import type { StoryCard } from "./story";

const story = (kind: string): StoryCard => ({ kind, title: `${kind} title`, body: `${kind} body`, source: null });

/** The real montage with every stats card and every AI kind, in the order buildCards puts them. */
const FULL = buildCards(sampleStats, CARD_SPECS.map((s) => story(s.kind)));

describe("contrast", () => {
  it("matches the WCAG formula at the extremes", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
  });

  it("accepts lowercase hex", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 1);
  });

  it.each(["", "#FFF", "FFFFFF", "#GGGGGG", "#FFFFFFF", "red", "#12345"])("throws on %j instead of guessing", (bad) => {
    expect(() => contrast(bad, "#000000")).toThrow(/hex/i);
    expect(() => contrast("#000000", bad)).toThrow(/hex/i);
  });
});

describe("PALETTES", () => {
  it.each(Object.entries(PALETTES))("%s: fg passes 4.5:1 and accent passes 3:1 on bg", (_key, p) => {
    expect(contrast(p.fg, p.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.accent, p.bg)).toBeGreaterThanOrEqual(3);
  });
});

describe("paletteFor", () => {
  it("gives every stats card and every AI kind its own palette, not the fallback", () => {
    expect(FULL.length).toBeGreaterThan(CARD_SPECS.length);
    for (const c of FULL) expect(paletteFor(c.id), c.id).not.toBe("fallback");
    for (const spec of CARD_SPECS) expect(paletteFor(`story-${spec.kind}`), spec.kind).not.toBe("fallback");
  });

  it("never repeats a palette on neighbouring cards", () => {
    for (let i = 1; i < FULL.length; i++) expect(FULL[i].palette, FULL[i].id).not.toBe(FULL[i - 1].palette);
  });

  it("falls back for an unknown story kind", () => {
    expect(paletteFor("story-busiest_week")).toBe("fallback");
  });

  it("switches to the second fallback when the previous card already used the first", () => {
    expect(paletteFor("story-busiest_week", "fallback")).toBe("fallbackAlt");
    expect(paletteFor("story-busiest_week", "fallbackAlt")).toBe("fallback");
    expect(paletteFor("intro", "orange")).toBe("orange");
  });
});

describe("assignPalettes", () => {
  it("keeps every known card's palette", () => {
    const ids = FULL.map((c) => c.id);
    expect(assignPalettes(ids)).toEqual(ids.map((id) => paletteFor(id)));
  });

  it("never puts the same palette on neighbouring unknown story kinds", () => {
    const ids = buildCards(sampleStats, [story("busiest_week"), story("first_commit"), story("quiet_month")]).map((c) => c.id);
    expect(ids.slice(-4)).toEqual(["story-busiest_week", "story-first_commit", "story-quiet_month", "outro"]);
    const keys = assignPalettes(ids);
    expect(keys.slice(-4)).toEqual(["fallback", "fallbackAlt", "fallback", "orange"]);
    for (let i = 1; i < keys.length; i++) expect(keys[i], ids[i]).not.toBe(keys[i - 1]);
  });
});

describe("paletteStyle", () => {
  it("exposes bg, fg and accent as CSS variables", () => {
    const key: PaletteKey = "indigo";
    expect(paletteStyle(key)).toEqual({ "--bg": PALETTES.indigo.bg, "--fg": PALETTES.indigo.fg, "--accent": PALETTES.indigo.accent });
  });
});
