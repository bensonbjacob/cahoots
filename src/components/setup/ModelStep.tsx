"use client";

import { useEffect, useState } from "react";
import type { CardModel } from "@/lib/rag/card";
import { call } from "./api";
import { MODEL_CHOICES } from "./models";

export function ModelStep({
  hasKey,
  model,
  onModel,
  onBack,
  onNext,
  onSkipped,
}: {
  hasKey: boolean;
  model: CardModel;
  onModel: (m: CardModel) => void;
  onBack: () => void;
  onNext: () => void;
  onSkipped: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!hasKey) onSkipped();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasKey]);

  if (!hasKey) return null;

  async function next() {
    setBusy(true);
    setError(null);
    try {
      await call("/api/setup/settings", { method: "POST", body: { model } });
      onNext();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the model.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="setup-body">
      <p className="setup-eyebrow">Model</p>
      <h1 id="setup-heading" tabIndex={-1} className="setup-h">
        Who writes the cards?
      </h1>
      <p className="setup-lede">Claude writes five story cards. Sonnet costs about two cents a card. Opus costs about five and writes the best ones.</p>
      <fieldset className="setup-fieldset">
        <legend className="setup-label">Card model</legend>
        <div className="setup-choices setup-choices-col">
          {MODEL_CHOICES.map((m) => (
            <label key={m.id} className="setup-choice setup-choice-wide">
              <input type="radio" name="model" value={m.id} checked={model === m.id} onChange={() => onModel(m.id)} />
              <span>
                <strong>{m.name}</strong>
                <span className="setup-small">{m.note}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="setup-error">
          {error}
        </p>
      )}
      <div className="setup-actions">
        <button type="button" className="btn btn-main" disabled={busy} onClick={() => void next()}>
          Use this model
        </button>
        <button type="button" className="btn btn-link" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}
