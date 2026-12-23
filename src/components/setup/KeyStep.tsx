"use client";

import { useEffect, useRef, useState } from "react";
import type { KeySource } from "@/lib/setup/contract";
import { call } from "./api";

const SOURCE_WORDS: Record<KeySource, string> = {
  env: "from your environment",
  "secrets-file": "from your secrets file",
  keychain: "in this Mac's Keychain",
  file: "in a private file on this computer",
};

export function KeyStep({
  present,
  source,
  onSaved,
  onContinue,
  onSkip,
  onBack,
}: {
  present: boolean;
  source: KeySource | null;
  onSaved: (source: KeySource) => void;
  onContinue: () => void;
  onSkip: () => void;
  onBack: () => void;
}) {
  const [key, setKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const d = await call<{ source: KeySource }>("/api/setup/key", { method: "POST", body: { key: key.trim() } });
      setKey("");
      onSaved(d.source);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the key.");
    } finally {
      setBusy(false);
    }
  }

  const showInput = !present || replacing;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (replacing) input.current?.focus();
  }, [replacing]);

  return (
    <div className="setup-body">
      <p className="setup-eyebrow">Anthropic key</p>
      <h1 id="setup-heading" tabIndex={-1} className="setup-h">
        Want story cards too?
      </h1>
      <p className="setup-lede">
        Optional. With a key, Claude also writes five story cards from redacted excerpts. Without one you still get all the number cards. The key is kept in your Mac&rsquo;s Keychain, or in a
        private file on other systems. It never goes to the browser.
      </p>

      {present && !replacing && (
        <p className="setup-found" aria-live="polite">
          A key is already set up{source ? ` (${SOURCE_WORDS[source]})` : ""}.
        </p>
      )}

      {showInput && (
        <div className="setup-field">
          <label htmlFor="api-key" className="setup-label">
            Anthropic API key
          </label>
          <input
            id="api-key"
            ref={input}
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="setup-input"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "key-error" : "key-help"}
          />
          <p id="key-help" className="setup-small">
            Need one?{" "}
            <a href="https://platform.claude.com/docs/en/get-api-key" target="_blank" rel="noreferrer">
              How to get an API key
            </a>
            .
          </p>
        </div>
      )}
      {error && (
        <p id="key-error" role="alert" className="setup-error">
          {error}
        </p>
      )}

      <div className="setup-actions">
        {showInput ? (
          <button type="button" className="btn btn-main" disabled={busy || key.trim() === ""} onClick={() => void save()}>
            {busy ? "Checking the key..." : "Check and save key"}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-main" onClick={onContinue}>
              Continue with this key
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setReplacing(true)}>
              Replace key
            </button>
          </>
        )}
        {!present && (
          <button type="button" className="btn btn-ghost" onClick={onSkip}>
            Skip: number cards only
          </button>
        )}
        <button type="button" className="btn btn-link" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}
