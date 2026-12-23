import type { CSSProperties } from "react";

/** One full-bleed color per card, picked for its subject. fg is body text, accent is display text only. */
export const PALETTES = {
  orange: { bg: "#FF6A3D", fg: "#1F0E08", accent: "#1F0E08" },
  cobalt: { bg: "#2B49E8", fg: "#F6F4FF", accent: "#FFF6E8" },
  mustard: { bg: "#FFC42E", fg: "#22190B", accent: "#22190B" },
  sky: { bg: "#8FD6FF", fg: "#0B2340", accent: "#B3260F" },
  tomato: { bg: "#C92A1B", fg: "#FFF4E6", accent: "#FFD24A" },
  indigo: { bg: "#1E1660", fg: "#EFEDFF", accent: "#FFD84D" },
  plum: { bg: "#A01C68", fg: "#FFEFF8", accent: "#FFB8DD" },
  forest: { bg: "#0C4A3C", fg: "#EDF8E4", accent: "#C6F24E" },
  slate: { bg: "#2B2F36", fg: "#EEF0F2", accent: "#F0B43C" },
  teal: { bg: "#1FC99B", fg: "#06281F", accent: "#06281F" },
  rose: { bg: "#FFB3C7", fg: "#3A0A1C", accent: "#B0123F" },
  ochre: { bg: "#FFA24A", fg: "#2B1403", accent: "#7D1D00" },
  midnight: { bg: "#0C2D66", fg: "#EAF2FF", accent: "#8CC8FF" },
  fallback: { bg: "#E3DED3", fg: "#1A1714", accent: "#5B3A9E" },
  fallbackAlt: { bg: "#D5E2D0", fg: "#1A1714", accent: "#8A2F5B" },
} satisfies Record<string, Palette>;

export interface Palette {
  bg: string;
  fg: string;
  accent: string;
}
export type PaletteKey = keyof typeof PALETTES;

const BY_CARD: Record<string, PaletteKey> = {
  intro: "orange",
  totals: "cobalt",
  projects: "mustard",
  "busiest-day": "tomato",
  "latest-night": "indigo",
  "longest-session": "plum",
  tools: "slate",
  streak: "teal",
  outro: "orange",
  "story-biggest_launch": "sky",
  "story-hardest_bug": "forest",
  "story-proudest_moment": "rose",
  "story-change_of_plan": "ochre",
  "story-late_night_fix": "midnight",
};

/** Unknown kinds share two fallbacks, alternating so a run of them never sits on one color. */
export function paletteFor(cardId: string, previous?: PaletteKey): PaletteKey {
  return BY_CARD[cardId] ?? (previous === "fallback" ? "fallbackAlt" : "fallback");
}

/** Palettes for cards in montage order. */
export function assignPalettes(cardIds: string[]): PaletteKey[] {
  const keys: PaletteKey[] = [];
  for (const id of cardIds) keys.push(paletteFor(id, keys.at(-1)));
  return keys;
}

export function paletteStyle(key: PaletteKey): CSSProperties {
  const p = PALETTES[key];
  return { "--bg": p.bg, "--fg": p.fg, "--accent": p.accent } as CSSProperties;
}

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`Expected a #RRGGBB hex color, got ${JSON.stringify(hex)}`);
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two #RRGGBB colors. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
