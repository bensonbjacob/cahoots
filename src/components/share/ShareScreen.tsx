"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Stats } from "@/lib/stats";
import { CardFrame } from "@/components/montage/CardFrame";
import { buildCards } from "@/components/montage/cards";
import type { StoryCard } from "@/components/montage/story";
import { browserExporter, canvasToPng, cardText, type Exporter } from "@/lib/share/browser-export";
import { codenamesFor } from "@/lib/share/codenames";
import { applyNicknames, findLeaks, hiddenInData, namedProjects, withSpellings } from "@/lib/share/names";
import { aliasesFor, nicknameProblems, type ShareSettings } from "@/lib/share/settings";
import { useFocusTrap } from "@/components/useFocusTrap";
import { launchHeaders } from "@/lib/security/launch-token-client";
import { NicknameInput } from "./NicknameInput";
import "./share.css";

type Props = {
  stats: Stats;
  story: StoryCard[];
  label: string | null;
  settings: ShareSettings;
  onSettings: (s: ShareSettings) => void;
  onClose: () => void;
  exporter?: Exporter;
  /** Display name -> its folder spellings, so a hidden project's old names are checked too. */
  spellings?: Record<string, string[]>;
  /** For tests. */
  fetcher?: typeof fetch;
  /** Sample data is made up, so its nicknames are not checked (a fresh install has no terms file yet). */
  sample?: boolean;
};

type Check = "ok" | "blocked" | "error";

/** The local date, for file names. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const toggle = (list: string[], item: string, on: boolean) => (on ? [...new Set([...list, item])] : list.filter((x) => x !== item));
const aborted = () => new DOMException("Export cancelled", "AbortError");

const DOWNLOAD_GAP_MS = 250;
const NO_SPELLINGS: Record<string, string[]> = {};

export function ShareScreen({
  stats,
  story,
  label,
  settings,
  onSettings,
  onClose,
  exporter = browserExporter,
  spellings = NO_SPELLINGS,
  fetcher = fetch,
  sample = false,
}: Props) {
  const projects = useMemo(() => namedProjects(stats, story), [stats, story]);
  const codes = useMemo(() => codenamesFor(projects), [projects]);
  // Only hidden names from this data are checked; the full list stays saved for other data.
  const active = useMemo(
    () => ({ ...settings, hidden: hiddenInData(settings.hidden, stats, projects) }),
    [settings, stats, projects],
  );
  // The checklist names cards from the real data; the preview and the files use the nicknamed data.
  const allCards = useMemo(() => buildCards(stats, story), [stats, story]);
  const shown = useMemo(() => applyNicknames(stats, story, aliasesFor(active, projects)), [stats, story, active, projects]);
  const picked = useMemo(
    () => buildCards(shown.stats, shown.story).filter((c) => !settings.excluded.includes(c.id)),
    [shown, settings.excluded],
  );
  const baseProblems = useMemo(() => nicknameProblems(active, projects), [active, projects]);

  // The browser has no private terms, so each typed nickname is checked by the server. No answer yet,
  // or a failed request, blocks saving the same as a blocked nickname.
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const asked = useRef(new Set<string>());
  const typed = useMemo(
    () => (sample ? [] : aliasesFor(active, projects).filter((a) => active.nicknames[a.project]?.trim())),
    [active, projects, sample],
  );
  useEffect(() => {
    const todo = [...new Set(typed.map((a) => a.nickname))].filter((n) => !asked.current.has(n));
    if (todo.length === 0) return;
    for (const n of todo) asked.current.add(n);
    const settle = (f: (n: string, i: number) => Check) => setChecks((c) => ({ ...c, ...Object.fromEntries(todo.map((n, i) => [n, f(n, i)])) }));
    fetcher("/api/share/nickname-check", {
      method: "POST",
      headers: { "content-type": "application/json", ...launchHeaders() },
      body: JSON.stringify({ nicknames: todo }),
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        const blocked: unknown = json?.data?.blocked;
        if (!res.ok || !Array.isArray(blocked) || blocked.length !== todo.length) throw new Error("bad answer");
        settle((_, i) => (blocked[i] === false ? "ok" : "blocked"));
      })
      .catch(() => {
        for (const n of todo) asked.current.delete(n);
        settle(() => "error");
      });
  }, [typed, fetcher]);

  const problems = useMemo(() => {
    const out = { ...baseProblems };
    for (const { project, nickname } of typed) {
      if (out[project]) continue;
      const c = checks[nickname];
      if (c === "ok") continue;
      out[project] =
        c === "blocked"
          ? "This nickname contains a word on your private list."
          : c === "error"
            ? "Couldn't check this nickname against your private list. Change it to try again."
            : "Checking this nickname against your private list…";
    }
    return out;
  }, [baseProblems, typed, checks]);

  const [preview, setPreview] = useState(0);
  const [canMp4, setCanMp4] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [grain, setGrain] = useState<"low" | undefined>();
  const [status, setStatus] = useState("");
  const abort = useRef<AbortController | null>(null);
  const stage = useRef<(HTMLDivElement | null)[]>([]);
  const dialog = useRef<HTMLDivElement>(null);
  const starter = useRef<HTMLElement | null>(null);

  useEffect(() => {
    dialog.current?.focus();
  }, []);
  useFocusTrap(dialog);

  // Nickname commits are debounced, so they read the latest settings rather than the render they started in.
  const latest = useRef(settings);
  useEffect(() => {
    latest.current = settings;
  });

  // The Cancel button disappears when the work ends, so focus goes back to the button that started it.
  useEffect(() => {
    if (!busy && (document.activeElement === document.body || !dialog.current?.contains(document.activeElement))) {
      starter.current?.focus();
    }
  }, [busy]);

  // Closing the panel mid-export stops the export rather than saving a file later.
  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    let live = true;
    exporter.canMp4().then(
      (ok) => live && setCanMp4(ok),
      () => live && setCanMp4(false),
    );
    return () => {
      live = false;
    };
  }, [exporter]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const blocked = picked.length === 0 || Object.keys(problems).length > 0;
  const isStory = picked.map((c) => c.id.startsWith("story-"));

  const noteId = "share-save-note";
  const why =
    picked.length === 0
      ? "Pick at least one card to save."
      : Object.keys(problems).length > 0
        ? "Fix the nickname problem above to save, or wait for the check to finish."
        : "";

  async function run(kind: "gif" | "mp4" | "images") {
    if (busy) return;
    starter.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const nodes = stage.current.slice(0, picked.length).filter((n): n is HTMLDivElement => n !== null);
    // The last line of defence: what is actually on each card, not what the swapper meant to do.
    for (const [i, card] of picked.entries()) {
      const n = stage.current[i];
      const leaks = n ? findLeaks(cardText(n), withSpellings(active.hidden, spellings)) : [];
      if (leaks.length > 0) {
        // Named as in the Cards list, so the user can find the box to untick.
        const title = allCards.find((c) => c.id === card.id)?.title ?? card.title;
        setStatus(`Stopped: ${leaks[0]} still appears on ${title}. Untick that card or change the nickname. Nothing was saved.`);
        return;
      }
    }
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    setProgress(0);
    setStatus(kind === "images" ? "Saving images…" : `Making your ${kind.toUpperCase()}…`);
    if (kind === "gif") setGrain("low");
    try {
      // Let the low-grain style apply before capturing.
      await new Promise((r) => setTimeout(r, 30));
      const canvases: HTMLCanvasElement[] = [];
      for (const n of nodes) {
        if (ac.signal.aborted) throw aborted();
        canvases.push(await exporter.capture(n));
        if (kind === "images") setProgress(canvases.length / nodes.length);
      }
      if (kind === "images") {
        const blobs = await Promise.all(canvases.map(canvasToPng));
        if (ac.signal.aborted) throw aborted();
        // Downloads fired back to back from one tick (after async capture, so past the click) lost one
        // of three in a make-media run; a short gap between them keeps each its own download.
        for (const [i, b] of blobs.entries()) {
          if (i > 0) await new Promise((r) => setTimeout(r, DOWNLOAD_GAP_MS));
          if (ac.signal.aborted) throw aborted();
          exporter.download(b, `cahoots-${String(i + 1).padStart(2, "0")}-${picked[i].id}.png`, "image/png");
        }
        setStatus(`Saved ${blobs.length} image${blobs.length === 1 ? "" : "s"}.`);
      } else if (kind === "gif") {
        const { bytes, overTarget } = await exporter.gif(canvases, isStory, { signal: ac.signal, onProgress: setProgress });
        exporter.download(bytes, `cahoots-${today()}.gif`, "image/gif");
        setStatus(overTarget ? "This GIF is over 10 MB; some chat apps may not preview it." : "Saved your GIF.");
      } else {
        const bytes = await exporter.mp4(canvases, isStory, { signal: ac.signal, onProgress: setProgress });
        exporter.download(bytes, `cahoots-${today()}.mp4`, "video/mp4");
        setStatus("Saved your MP4.");
      }
    } catch (err) {
      setStatus(
        err instanceof DOMException && err.name === "AbortError"
          ? "Cancelled. Nothing was saved."
          : `Couldn't save: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setGrain(undefined);
      setBusy(false);
      abort.current = null;
    }
  }

  const at = Math.min(preview, Math.max(0, picked.length - 1));
  const current = picked[at];

  return (
    <div className="share" role="dialog" aria-modal="true" aria-labelledby="share-title" tabIndex={-1} ref={dialog}>
      <header className="share-head">
        <h2 id="share-title">Share your cards</h2>
        <button type="button" className="ctl" onClick={onClose} disabled={busy}>
          Close
        </button>
      </header>

      <div className="share-body">
        <section className="share-col" aria-labelledby="share-cards">
          {/* Locked while an export runs: edits then would change the stage after the leak check. */}
          <fieldset className="share-fields" disabled={busy}>
            <h3 id="share-cards">Cards</h3>
            <ul className="share-list">
              {allCards.map((c) => (
                <li key={c.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!settings.excluded.includes(c.id)}
                      onChange={(e) => onSettings({ ...settings, excluded: toggle(settings.excluded, c.id, !e.target.checked) })}
                    />
                    {c.title}
                  </label>
                </li>
              ))}
            </ul>

            <h3 id="share-names">Hide project names</h3>
            <ul className="share-list" aria-labelledby="share-names">
              {projects.map((p) => {
                const hidden = settings.hidden.includes(p);
                return (
                  <li key={p}>
                    <label>
                      <input
                        type="checkbox"
                        aria-label={`Hide ${p}`}
                        checked={hidden}
                        onChange={(e) => onSettings({ ...settings, hidden: toggle(settings.hidden, p, e.target.checked) })}
                      />
                      <span className="share-hide">Hide</span>
                      {p}
                    </label>
                    {hidden && (
                      <>
                        <NicknameInput
                          label={`Nickname for ${p}`}
                          placeholder={codes.get(p)}
                          invalid={!!problems[p]}
                          errorId={`share-problem-${projects.indexOf(p)}`}
                          value={settings.nicknames[p] ?? ""}
                          onCommit={(v) =>
                            onSettings({ ...latest.current, nicknames: { ...latest.current.nicknames, [p]: v } })
                          }
                        />
                        {problems[p] && (
                          <p className="share-problem" role="alert" id={`share-problem-${projects.indexOf(p)}`}>
                            {problems[p]}
                          </p>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        </section>

        <section className="share-preview" aria-label="Preview">
          <div className="sr-only" aria-live="polite" aria-atomic="true" data-testid="share-preview-live">
            {current ? `Card ${at + 1} of ${picked.length}: ${current.title}` : "No cards picked"}
          </div>
          <div className="viewer">
            {current ? (
              <div role="group" aria-roledescription="card" aria-label={`${at + 1} of ${picked.length}: ${current.title}`} style={{ display: "contents" }}>
                <CardFrame card={current} number={at + 1} total={picked.length} label={label} mode="export" />
              </div>
            ) : (
              <p className="share-empty">Pick at least one card</p>
            )}
          </div>
          <div className="controls">
            <button type="button" className="ctl" onClick={() => at > 0 && setPreview(at - 1)} aria-disabled={at === 0}>
              Back
            </button>
            <button type="button" className="ctl" onClick={() => at < picked.length - 1 && setPreview(at + 1)} aria-disabled={at >= picked.length - 1}>
              Next
            </button>
          </div>
        </section>
      </div>

      <footer className="share-foot">
        <button type="button" className="ctl ctl-save" onClick={() => run("gif")} disabled={blocked} aria-disabled={busy || undefined} aria-busy={busy || undefined} aria-describedby={why ? noteId : undefined}>
          Save GIF
        </button>
        <button type="button" className="ctl ctl-save" onClick={() => run("mp4")} disabled={blocked || canMp4 !== true} aria-disabled={busy || undefined} aria-busy={busy || undefined} aria-describedby={why ? noteId : undefined}>
          Save MP4
        </button>
        <button type="button" className="ctl" onClick={() => run("images")} disabled={blocked} aria-disabled={busy || undefined} aria-busy={busy || undefined} aria-describedby={why ? noteId : undefined}>
          Save images
        </button>
        {busy && (
          <>
            <progress value={progress} max={1} aria-label="Export progress" />
            <button type="button" className="ctl" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          </>
        )}
        {canMp4 === false && <p className="share-note">{"Your browser can't make videos. Try Chrome or Safari 16.4 or later."}</p>}
        {why && (
          <p id={noteId} className="share-note">
            {why}
          </p>
        )}
        <p role="status" className="share-status">
          {status}
        </p>
      </footer>

      <div className="viewer export-stage" aria-hidden="true" data-grain={grain}>
        {picked.map((c, i) => (
          <CardFrame
            key={c.id}
            ref={(el) => {
              stage.current[i] = el;
            }}
            card={c}
            number={i + 1}
            total={picked.length}
            label={label}
            mode="export"
          />
        ))}
      </div>
    </div>
  );
}
