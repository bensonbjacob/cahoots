"use client";

import { useEffect, useRef, useState } from "react";
import { call } from "./api";

export function TermsStep({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const backRef = useRef<HTMLButtonElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);

  useEffect(() => {
    if (confirming) backRef.current?.focus();
    else if (wasConfirming.current) skipRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  useEffect(() => {
    let live = true;
    call<{ count: number; terms: string[] }>("/api/setup/terms")
      .then((d) => live && setText(d.terms.join("\n")))
      .catch(() => undefined)
      .finally(() => live && setLoaded(true));
    return () => {
      live = false;
    };
  }, []);

  async function save(body: { terms: string[] } | { none: true }) {
    setBusy(true);
    setError(null);
    try {
      await call("/api/setup/terms", { method: "POST", body });
      onNext();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your terms.");
    } finally {
      setBusy(false);
    }
  }

  const terms = text
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);

  return (
    <div className="setup-body">
      <p className="setup-eyebrow">Private terms</p>
      <h1 id="setup-heading" tabIndex={-1} className="setup-h">
        What must never show up on a card?
      </h1>
      <p className="setup-lede">
        Cahoots strips these from everything it reads, before anything is stored. Only short excerpts go to the
        Anthropic API when it writes your cards, and only cards you choose to export leave this computer. Start with
        your own name, then add clients and your street.
      </p>
      <div className="setup-field">
        <label htmlFor="terms" className="setup-label">
          One per line
        </label>
        <textarea
          id="terms"
          className="setup-input setup-textarea"
          rows={7}
          value={text}
          disabled={!loaded}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "terms-error" : undefined}
        />
      </div>
      {error && (
        <p id="terms-error" role="alert" className="setup-error">
          {error}
        </p>
      )}
      {confirming ? (
        <div role="alertdialog" aria-labelledby="skip-title" aria-describedby="skip-text" className="setup-field">
          <p id="skip-title" className="setup-label">
            Skip without adding your name?
          </p>
          <p id="skip-text" className="setup-lede">
            Cahoots can only hide what it can recognize, like keys and emails. Without your name, clients and
            street, they can appear in the excerpts sent to Anthropic, and on your cards.
          </p>
          <div className="setup-actions">
            <button ref={backRef} type="button" className="btn btn-main" disabled={busy} onClick={() => setConfirming(false)}>
              Go back and add names
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void save({ none: true })}>
              Skip anyway
            </button>
          </div>
        </div>
      ) : (
        <div className="setup-actions">
          <button type="button" className="btn btn-main" disabled={busy || terms.length === 0} onClick={() => void save({ terms })}>
            Save and continue
          </button>
          <button ref={skipRef} type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirming(true)}>
            I have nothing to add
          </button>
          <button type="button" className="btn btn-link" onClick={onBack}>
            Back
          </button>
        </div>
      )}
    </div>
  );
}
