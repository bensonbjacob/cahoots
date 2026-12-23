"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Stats } from "@/lib/stats";
import { EMPTY_NAME_MAP, type NameMap } from "@/lib/projects/catalog";
import { applyNicknames, findLeaks, hiddenInData, namedProjects, withSpellings } from "@/lib/share/names";
import { aliasesFor } from "@/lib/share/settings";
import { CardFrame } from "./CardFrame";
import { buildCards, yearLabel } from "./cards";
import { paletteStyle } from "./palette";
import type { StoryCard } from "./story";
import { useShareSettings } from "./useShareSettings";
import "./montage.css";

const loading = () => (
  <p role="status" className="sr-only">
    Loading…
  </p>
);
const ShareScreen = dynamic(() => import("@/components/share/ShareScreen").then((m) => m.ShareScreen), { ssr: false, loading });
const ProjectsPanel = dynamic(() => import("@/components/projects/ProjectsPanel").then((m) => m.ProjectsPanel), { ssr: false, loading });

const SWIPE_PX = 40;

type Props = {
  stats: Stats;
  story: StoryCard[];
  sample: boolean;
  /** Old spellings of each project's name; no folder paths. */
  names?: NameMap;
};

export function Montage({ stats, story, sample, names = EMPTY_NAME_MAP }: Props) {
  const [settings, setSettings] = useShareSettings();
  const projects = useMemo(() => namedProjects(stats, story), [stats, story]);
  // Hidden names are swapped on the data, so the montage, Save image and exports all agree.
  const shown = useMemo(() => applyNicknames(stats, story, aliasesFor(settings, projects)), [stats, story, settings, projects]);
  const cards = useMemo(() => buildCards(shown.stats, shown.story), [shown]);
  const label = yearLabel(stats);
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reading, setReading] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  const projectsButton = useRef<HTMLButtonElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);

  const go = useCallback(
    (target: number) => {
      const next = Math.max(0, Math.min(cards.length - 1, target));
      if (next === index) return;
      setDir(next > index ? 1 : -1);
      setIndex(next);
      setStatus("");
    },
    [cards.length, index],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The Share and Projects screens have their own keys.
      if (sharing || editing) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const onButton = e.target instanceof HTMLElement && e.target.closest("button, a");
      switch (e.key) {
        case "ArrowRight":
          go(index + 1);
          break;
        case " ":
          if (onButton) return;
          go(index + 1);
          break;
        case "ArrowLeft":
          go(index - 1);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, index, cards.length, sharing, editing]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    pointer.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointer.current;
    pointer.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
      go(dx < 0 ? index + 1 : index - 1);
      return;
    }
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const rect = e.currentTarget.getBoundingClientRect();
    go(e.clientX < rect.left + rect.width * 0.3 ? index - 1 : index + 1);
  };

  const card = cards[index];

  const closeShare = useCallback(() => {
    setSharing(false);
    shareButton.current?.focus();
  }, []);

  const closeProjects = useCallback(() => {
    setEditing(false);
    projectsButton.current?.focus();
  }, []);

  const save = async () => {
    const node = cardRef.current;
    if (!node || saving) return;
    setSaving(true);
    try {
      const { canvasToPng, captureCard, cardText, downloadBytes } = await import("@/lib/share/browser-export");
      // The same last check as the Share screen: what is actually on the card.
      const leaks = findLeaks(cardText(node), withSpellings(hiddenInData(settings.hidden, stats, projects), names.spellings));
      if (leaks.length > 0) {
        setStatus(`Stopped: ${leaks[0]} still appears on this card. Nothing was saved.`);
        return;
      }
      setStatus("Saving image…");
      const png = await canvasToPng(await captureCard(node));
      const filename = `cahoots-${String(index + 1).padStart(2, "0")}-${card.id}.png`;
      downloadBytes(png, filename, "image/png");
      setStatus(`Saved ${filename}`);
    } catch (err) {
      setStatus(`Couldn't save the image: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="montage">
      <h1 className="sr-only">Your year in builds</h1>

      <section className="stage" aria-roledescription="carousel" aria-label="Your year in builds">
        <div className="viewer" onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
          <div className="progress" aria-hidden>
            {cards.map((c, i) => (
              <span key={c.id} data-state={i < index ? "done" : i === index ? "now" : "todo"} />
            ))}
          </div>
          <CardFrame
            ref={cardRef}
            key={card.id}
            card={card}
            number={index + 1}
            total={cards.length}
            label={label}
            data-dir={dir}
            role="group"
            aria-roledescription="card"
            aria-label={`${index + 1} of ${cards.length}: ${card.title}`}
          />
        </div>
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          Card {index + 1} of {cards.length}: {card.title}
        </div>
        <div className="controls" data-more={sample ? undefined : ""}>
          <button type="button" className="ctl" onClick={() => go(index - 1)} aria-disabled={index === 0}>
            Back
          </button>
          <button type="button" className="ctl ctl-save" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save image"}
          </button>
          <button type="button" className="ctl ctl-more" ref={shareButton} onClick={() => setSharing(true)}>
            Share
          </button>
          {!sample && (
            <button type="button" className="ctl ctl-more" ref={projectsButton} onClick={() => setEditing(true)}>
              Projects
            </button>
          )}
          <button
            type="button"
            className="ctl"
            onClick={() => go(index + 1)}
            aria-disabled={index === cards.length - 1}
          >
            Next
          </button>
        </div>
        <div className="below">
          <p className="status" role="status">
            {status}
          </p>
          {card.text && (
            <button
              type="button"
              className="read-toggle"
              aria-expanded={reading}
              aria-controls={reading ? "card-text" : undefined}
              onClick={() => setReading((r) => !r)}
            >
              {reading ? "Hide text" : "Read as text"}
            </button>
          )}
        </div>
        {/* Outside the card, so Save image never captures it. Story copy can shrink to 12px on the card. */}
        {card.text && reading && (
          <section id="card-text" className="card-text" aria-label={`${card.title}, as text`}>
            <h2>{card.text.title}</h2>
            <p>{card.text.body}</p>
            {card.text.source && <p className="card-text-source">{card.text.source}</p>}
          </section>
        )}
      </section>

      {/* After the card in the page (screen readers and Tab reach the card first); CSS places it on the left. */}
      <aside className="rail rail-left" aria-label="About Cahoots">
        <Link href="/" className="wordmark">
          Cahoots
        </Link>
        <p className="rail-copy">
          Your sessions, prompts and commits, counted on this computer. Your raw history never leaves it.
        </p>
        {sample && <p className="sample-flag">Sample data. Every project and number here is made up.</p>}
        <dl className="keys">
          <div>
            <dt>
              <kbd>→</kbd> <kbd>space</kbd>
            </dt>
            <dd>Next card</dd>
          </div>
          <div>
            <dt>
              <kbd>←</kbd>
            </dt>
            <dd>Previous card</dd>
          </div>
          <div>
            <dt>Click</dt>
            <dd>Right side forward, left side back</dd>
          </div>
        </dl>
        {!sample && (
          <Link href="/setup" className="rail-link">
            Change the range, model or private terms
          </Link>
        )}
      </aside>

      <nav className="rail rail-right" aria-label="Cards">
        <ol className="index">
          {cards.map((c, i) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => go(i)}
                aria-current={i === index ? "step" : undefined}
              >
                <span className="index-n" style={paletteStyle(c.palette)}>
                  {i + 1}
                </span>
                {c.title}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      {sharing && (
        <ShareScreen
          stats={stats}
          story={story}
          label={label}
          settings={settings}
          onSettings={setSettings}
          onClose={closeShare}
          spellings={names.spellings}
          sample={sample}
        />
      )}
      {editing && <ProjectsPanel settings={settings} onSettings={setSettings} onClose={closeProjects} />}
    </main>
  );
}
