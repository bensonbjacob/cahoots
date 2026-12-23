import { describe, expect, it } from "vitest";
import { CARD_MODELS, DEFAULT_CARD_MODEL } from "@/lib/rag/card";
import { MODEL_CHOICES } from "./models";

describe("MODEL_CHOICES", () => {
  it("matches CARD_MODELS and runs cheapest to dearest, default in the middle", () => {
    expect(MODEL_CHOICES.map((m) => m.id).sort()).toEqual(Object.keys(CARD_MODELS).sort());
    const out = MODEL_CHOICES.map((m) => CARD_MODELS[m.id].price.output);
    expect(out).toEqual([...out].sort((a, b) => a - b));
    expect(MODEL_CHOICES[1].id).toBe(DEFAULT_CARD_MODEL);
  });
});
