import type { CardModel } from "@/lib/rag/card";

// Client-safe copy of the model list: importing CARD_MODELS would pull the Anthropic SDK,
// node:crypto and the key reader into the browser bundle. models.test.ts checks the ids and the
// price order against CARD_MODELS so the two cannot drift.
export const MODEL_CHOICES: readonly { id: CardModel; name: string; note: string }[] = [
  { id: "claude-haiku-5-5", name: "Haiku", note: "Cheapest and fastest. Plainer writing." },
  { id: "claude-sonnet-5-5", name: "Sonnet", note: "Good writing. About two cents a card." },
  { id: "claude-opus-5-5", name: "Opus", note: "The default, and the best writing. About five cents a card." },
];
