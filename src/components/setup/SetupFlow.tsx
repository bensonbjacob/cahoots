"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { PALETTES } from "@/components/montage/palette";
import type { PaletteKey } from "@/components/montage/palette";
import type { RunProgress, SetupSettings, SetupStatus } from "@/lib/setup/contract";
import { call } from "./api";
import { KeyStep } from "./KeyStep";
import { ModelStep } from "./ModelStep";
import { ProgressStep } from "./ProgressStep";
import { TermsStep } from "./TermsStep";
import { Welcome } from "./Welcome";
import "./setup.css";

type Step = "welcome" | "terms" | "key" | "model" | "progress";
const STEPS: readonly { id: Step; palette: PaletteKey; label: string }[] = [
  { id: "welcome", palette: "orange", label: "Welcome" },
  { id: "terms", palette: "cobalt", label: "Private terms" },
  { id: "key", palette: "forest", label: "Key" },
  { id: "model", palette: "mustard", label: "Model" },
  { id: "progress", palette: "indigo", label: "Build" },
];

export function SetupFlow() {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("welcome");
  const [resumed, setResumed] = useState<RunProgress | null>(null);
  const [settings, setSettings] = useState<SetupSettings | null>(null);
  const [hasKey, setHasKey] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await call<SetupStatus>("/api/setup/status");
      const run = await call<RunProgress>("/api/setup/run");
      setLoadError(null);
      setStatus(s);
      setSettings(s.settings);
      setHasKey(s.key.present);
      if (run.state === "running") {
        setResumed(run);
        setStep("progress");
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load setup.");
    }
  }, []);

  useEffect(() => {
    // Deferred a tick: load() sets state, which must not happen synchronously in the effect.
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const shownStep = useRef(step);
  useEffect(() => {
    // Only on a real step change: focusing on first mount would steal focus from the page load.
    if (shownStep.current === step) return;
    shownStep.current = step;
    document.getElementById("setup-heading")?.focus();
  }, [step]);

  const index = STEPS.findIndex((s) => s.id === step);
  const meta = STEPS[index];
  const pal = PALETTES[meta.palette];
  const style = { "--bg": pal.bg, "--fg": pal.fg, "--accent": pal.accent } as CSSProperties;
  const go = (s: Step) => setStep(s);

  return (
    <main className="setup" style={style} data-step={step}>
      <div className="setup-grain" aria-hidden />
      <div className="setup-inner">
        <section className="setup-main" aria-labelledby="setup-heading">
          <header className="setup-top">
            <Link href="/" className="setup-mark">
              Cahoots
            </Link>
            <p className="setup-count">
              <span className="setup-sr">Step </span>
              <span>
                {index + 1} of {STEPS.length}
              </span>
              <span className="setup-sr">, {meta.label}</span>
            </p>
          </header>

          {loadError && (
            <div role="alert" className="setup-error">
              <p>{loadError}</p>
              <button type="button" className="btn btn-ghost" onClick={() => void load()}>
                Try again
              </button>
            </div>
          )}
          {!status && !loadError && <p className="setup-lede">Looking at this computer...</p>}

          {status && settings && step === "welcome" && (
            <Welcome
              history={status.history}
              range={settings.range}
              onRange={(range) => setSettings({ ...settings, range })}
              onNext={() => go("terms")}
            />
          )}
          {status && step === "terms" && <TermsStep onBack={() => go("welcome")} onNext={() => go("key")} />}
          {status && step === "key" && (
            <KeyStep
              present={hasKey}
              source={status.key.source}
              onSaved={(source) => {
                setHasKey(true);
                setStatus({ ...status, key: { present: true, source } });
                go("model");
              }}
              onContinue={() => go("model")}
              onSkip={() => go("progress")}
              onBack={() => go("terms")}
            />
          )}
          {status && settings && step === "model" && (
            <ModelStep
              hasKey={hasKey}
              model={settings.model}
              onModel={(model) => setSettings({ ...settings, model })}
              onBack={() => go("key")}
              onNext={() => go("progress")}
              onSkipped={() => go("progress")}
            />
          )}
          {status && step === "progress" && (
            <ProgressStep initial={resumed} onBack={() => go(hasKey ? "model" : "key")} />
          )}
        </section>

        <aside className="setup-visual" aria-hidden>
          <span className="setup-bignum">{index + 1}</span>
          <div className="setup-stack">
            {STEPS.map((s, i) => (
              <div
                key={s.id}
                className="setup-card"
                data-state={i < index ? "done" : i === index ? "current" : "todo"}
                style={
                  {
                    "--c-bg": PALETTES[s.palette].bg,
                    "--c-fg": PALETTES[s.palette].fg,
                    "--i": i,
                  } as CSSProperties
                }
              >
                {i <= index && <span>{s.label}</span>}
              </div>
            ))}
          </div>
        </aside>
      </div>
    </main>
  );
}
