"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { type RunProgress, STEP_ORDER, type StepId, type StepProgress } from "@/lib/setup/contract";
import { call } from "./api";

const WORDS: Record<StepId, string> = {
  stats: "Making your number cards",
  cards: "Writing your story cards",
};
const STATE_WORDS: Record<StepProgress["state"], string> = {
  pending: "Waiting",
  running: "Working",
  done: "Done",
  failed: "Stopped",
  skipped: "Skipped",
};

export function ProgressStep({ initial, onBack }: { initial: RunProgress | null; onBack: () => void }) {
  const [run, setRun] = useState<RunProgress | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const issued = useRef(0);
  const applied = useRef(0);
  const nextSeq = () => ++issued.current;
  // A response only lands if no newer request has already been applied.
  const apply = useCallback((seq: number, next: RunProgress) => {
    if (seq < applied.current) return;
    applied.current = seq;
    setRun(next);
  }, []);

  const start = useCallback(async () => {
    setError(null);
    try {
      const seq = nextSeq();
      apply(seq, await call<RunProgress>("/api/setup/run", { method: "POST" }));
    } catch (e) {
      try {
        const seq = nextSeq();
        const current = await call<RunProgress>("/api/setup/run");
        if (current.state === "running") return apply(seq, current);
      } catch {
        // report the original failure
      }
      setError(e instanceof Error ? e.message : "Could not start.");
    }
  }, [apply]);

  useEffect(() => {
    if (initial || started.current) return;
    started.current = true;
    void start();
  }, [initial, start]);

  const running = run?.state === "running";
  const link = useRef<HTMLAnchorElement>(null);
  const wasRunning = useRef(false);
  const done = run?.state === "done";
  useEffect(() => {
    if (done && wasRunning.current) link.current?.focus();
    wasRunning.current = running;
  }, [done, running]);
  useEffect(() => {
    if (!running) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const seq = nextSeq();
      try {
        const next = await call<RunProgress>("/api/setup/run");
        if (!stopped) apply(seq, next);
      } catch (e) {
        if (!stopped) setError(e instanceof Error ? e.message : "Lost contact with Cahoots.");
      }
      if (!stopped) timer = setTimeout(() => void tick(), 1000);
    };
    timer = setTimeout(() => void tick(), 1000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [running, apply]);

  async function cancel() {
    try {
      await call("/api/setup/run", { method: "DELETE" });
      const seq = nextSeq();
      apply(seq, await call<RunProgress>("/api/setup/run"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel.");
    }
  }

  const steps = STEP_ORDER.map(
    (id): StepProgress => run?.steps.find((s) => s.id === id) ?? { id, state: "pending" },
  );
  const failed = steps.find((s) => s.state === "failed");
  const latest = [...steps].reverse().find((s) => s.state !== "pending");
  const announcement = latest ? `${WORDS[latest.id]}: ${STATE_WORDS[latest.state]}` : "";

  return (
    <div className="setup-body">
      <p className="setup-eyebrow">Build</p>
      <h1 id="setup-heading" tabIndex={-1} className="setup-h">
        {run?.state === "done" ? "Your cards are ready." : "Building your cards."}
      </h1>
      {run?.state !== "done" && (
        <p className="setup-lede">
          Your number cards come first. Story cards take another minute or two.
        </p>
      )}

      <p role="status" className="setup-sr">
        {announcement}
      </p>
      <ol className="setup-steps">
        {steps.map((s) => (
          <li key={s.id} className="setup-step" data-state={s.state}>
            <span className="setup-step-dot" aria-hidden />
            <div>
              <p className="setup-step-name">
                {WORDS[s.id]} <span className="setup-step-state">{STATE_WORDS[s.state]}</span>
              </p>
              {(s.detail || s.total !== undefined) && s.state !== "pending" && (
                <p className="setup-small">
                  {s.detail}
                  {s.done !== undefined && s.total !== undefined ? ` ${s.done} of ${s.total}` : ""}
                </p>
              )}
              {s.state === "failed" && s.error && (
                <div role="alert" className="setup-error">
                  <p>{s.error.message}</p>
                  {s.error.fix && <p>{s.error.fix}</p>}
                  {s.error.command && (
                    <pre className="setup-code">
                      <code>{s.error.command}</code>
                    </pre>
                  )}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>

      {error && (
        <p role="alert" className="setup-error">
          {error}
        </p>
      )}

      <div className="setup-actions">
        {run?.state === "done" && (
          <Link ref={link} href="/montage" className="btn btn-main btn-big">
            Open your cards
          </Link>
        )}
        {running && (
          <button type="button" className="btn btn-ghost" onClick={() => void cancel()}>
            Cancel
          </button>
        )}
        {(failed || run?.state === "failed" || run?.state === "cancelled" || (error && !running)) && (
          <button type="button" className="btn btn-main" onClick={() => void start()}>
            Try again
          </button>
        )}
        {!running && run?.state !== "done" && (
          <button type="button" className="btn btn-link" onClick={onBack}>
            Back
          </button>
        )}
      </div>
    </div>
  );
}
