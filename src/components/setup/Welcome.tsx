"use client";

import { useState } from "react";
import { type HistoryProbe, type RangePreset, sinceFor } from "@/lib/setup/contract";
import { call, formatDay } from "./api";

const RANGES: readonly { id: RangePreset; label: string }[] = [
  { id: "year", label: "This year" },
  { id: "month", label: "Last 30 days" },
  { id: "all", label: "Everything" },
];

export function Welcome({
  history,
  range,
  onRange,
  onNext,
}: {
  history: HistoryProbe;
  range: RangePreset;
  onRange: (r: RangePreset) => void;
  onNext: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const since = sinceFor(range);
  const shortHistory = since && history.sessionsSince && history.sessionsSince > since;

  async function choose(r: RangePreset) {
    const before = range;
    setError(null);
    onRange(r);
    try {
      await call("/api/setup/settings", { method: "POST", body: { range: r } });
    } catch (e) {
      onRange(before);
      setError(e instanceof Error ? e.message : "Could not save that choice.");
    }
  }

  return (
    <div className="setup-body">
      <p className="setup-eyebrow">Welcome</p>
      <h1 id="setup-heading" tabIndex={-1} className="setup-h">
        Your work, as a stack of cards.
      </h1>
      <p className="setup-lede">
        Cahoots reads your Claude Code sessions and git history, then writes short cards about what you built.
        <strong> Your raw history never leaves this computer.</strong>
      </p>

      <div className="setup-found" aria-live="polite">
        {history.sessions === 0 ? (
          <p>
            No Claude Code sessions found on this computer. Cahoots finds your projects through them, so there is nothing
            to make cards from yet. You can still <a href="/montage?sample=1">look at the sample cards</a>.
          </p>
        ) : (
          <p>
            Found {history.sessions} {history.sessions === 1 ? "session" : "sessions"}
            {history.sessionsSince ? `, going back to ${formatDay(history.sessionsSince)}` : ""}.
          </p>
        )}
        {history.retentionDays === null && (
          <p className="setup-small">
            Claude Code deletes sessions after 30 days, so by next December most of this year&rsquo;s will be gone. To keep
            them, add <code>&quot;cleanupPeriodDays&quot;: 400</code> to <code>~/.claude/settings.json</code>.
          </p>
        )}
      </div>

      <fieldset className="setup-fieldset">
        <legend className="setup-label">Build cards for</legend>
        <div className="setup-choices">
          {RANGES.map((r) => (
            <label key={r.id} className="setup-choice">
              <input type="radio" name="range" value={r.id} checked={range === r.id} onChange={() => void choose(r.id)} />
              <span>{r.label}</span>
            </label>
          ))}
        </div>
        <p className="setup-small" aria-live="polite">
          {since ? `Starting ${formatDay(since)}.` : "From the first commit and session found."}
          {shortHistory &&
            ` Sessions only go back to ${formatDay(history.sessionsSince as string)}; commits cover the whole range.`}
        </p>
      </fieldset>

      {error && (
        <p role="alert" className="setup-error">
          {error}
        </p>
      )}
      <div className="setup-actions">
        <button type="button" className="btn btn-main" onClick={onNext}>
          Continue
        </button>
      </div>
    </div>
  );
}
