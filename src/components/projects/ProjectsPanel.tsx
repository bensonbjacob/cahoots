"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { type DetectedProject, type ProjectEdits, resolveProjects, storedNames } from "@/lib/projects/catalog";
import { plural } from "@/components/montage/format";
import { carryShareSettings, type ShareSettings } from "@/lib/share/settings";
import { useFocusTrap } from "@/components/useFocusTrap";
import { launchHeaders } from "@/lib/security/launch-token-client";
import "./projects.css";

type Props = {
  onClose: () => void;
  /** Share choices keyed by project name: carried over when a save renames a project. */
  settings: ShareSettings;
  onSettings: (s: ShareSettings) => void;
  /** After a save the stats are rebuilt; the montage reloads to show them. */
  onSaved?: () => void;
  fetcher?: typeof fetch;
};

interface Draft {
  name: string;
  hidden: boolean;
  mergeInto: string;
}

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; catalog: DetectedProject[]; edits: ProjectEdits };

export const NAME_MAX = 60;

const reload = () => window.location.reload();

/** "/Users/sam/Developer/app" -> "~/Developer/app", without knowing whose computer it is. */
export function shortFolder(folder: string): string {
  return folder.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

const nameKey = (s: string) => s.trim().toLowerCase();

const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;

function draftsFrom(catalog: DetectedProject[], edits: ProjectEdits): Record<string, Draft> {
  const stored = storedNames(catalog);
  return Object.fromEntries(
    catalog.map((p) => {
      const e = edits.projects[p.id] ?? {};
      return [p.id, { name: e.name ?? stored.get(p.id)!, hidden: Boolean(e.hidden), mergeInto: e.mergeInto ?? "" }];
    }),
  );
}

/** The edits to save: only what differs from the defaults (stored names), for projects still detected (the server refuses others). */
export function editsFrom(catalog: DetectedProject[], drafts: Record<string, Draft>, base: ProjectEdits): ProjectEdits {
  const stored = storedNames(catalog);
  const projects: ProjectEdits["projects"] = {};
  for (const p of catalog) {
    const d = drafts[p.id];
    const name = d.name.trim();
    const edit = {
      ...(name && name !== stored.get(p.id) ? { name } : {}),
      ...(d.hidden ? { hidden: true } : {}),
      ...(d.mergeInto ? { mergeInto: d.mergeInto } : {}),
    };
    if (Object.keys(edit).length > 0) projects[p.id] = edit;
  }
  return { ...base, projects };
}

/** Old display name -> new, for projects shown both before and after the save. */
export function renamesBetween(catalog: DetectedProject[], before: ProjectEdits, after: ProjectEdits) {
  const a = resolveProjects(catalog, before);
  const b = resolveProjects(catalog, after);
  const out: { from: string; to: string }[] = [];
  for (const p of catalog) {
    const x = a.get(p.id)!;
    const y = b.get(p.id)!;
    if (!x.hidden && x.name !== y.name && !out.some((r) => r.from === x.name)) out.push({ from: x.name, to: y.name });
  }
  return out;
}

export function ProjectsPanel({ onClose, settings, onSettings, onSaved = reload, fetcher = fetch }: Props) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialog.current?.focus();
  }, []);
  useFocusTrap(dialog);

  useEffect(() => {
    let live = true;
    fetcher("/api/projects", { headers: launchHeaders() })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.data) throw new Error(json.error ?? `The server answered ${res.status}.`);
        return json.data as { catalog: DetectedProject[]; edits: ProjectEdits };
      })
      .then(
        ({ catalog, edits }) => {
          if (!live) return;
          setDrafts(draftsFrom(catalog, edits));
          setLoad({ state: "ready", catalog, edits });
        },
        (err) => live && setLoad({ state: "error", message: err instanceof Error ? err.message : String(err) }),
      );
    return () => {
      live = false;
    };
  }, [fetcher]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  const catalog = useMemo(() => (load.state === "ready" ? load.catalog : []), [load]);
  const base = load.state === "ready" ? load.edits : null;
  const stored = useMemo(() => storedNames(catalog), [catalog]);
  const rows = useMemo(
    () => [...catalog].sort((a, b) => b.sessions + b.commits - (a.sessions + a.commits) || a.folderName.localeCompare(b.folderName)),
    [catalog],
  );
  const shownName = (id: string) => drafts[id]?.name.trim() || stored.get(id) || "";

  // Two projects left standing can't share a name: the cards couldn't tell them apart.
  const clashes = useMemo(() => {
    const seen = new Map<string, string[]>();
    for (const p of catalog) {
      const d = drafts[p.id];
      if (!d || d.hidden || d.mergeInto) continue;
      const key = nameKey(d.name.trim() || stored.get(p.id)!);
      seen.set(key, [...(seen.get(key) ?? []), p.id]);
    }
    return new Set([...seen.values()].filter((ids) => ids.length > 1).flat());
  }, [catalog, drafts, stored]);

  const next = useMemo(() => (base ? editsFrom(catalog, drafts, base) : null), [base, catalog, drafts]);
  const resolved = useMemo(() => (next ? resolveProjects(catalog, next) : null), [catalog, next]);
  const loadedResolved = useMemo(() => (base ? resolveProjects(catalog, base) : null), [catalog, base]);
  const wasHidden = (id: string) => Boolean(loadedResolved?.get(id)?.hidden && resolved && !resolved.get(id)?.hidden);
  const changed = base !== null && next !== null && JSON.stringify(next) !== JSON.stringify(editsFrom(catalog, draftsFrom(catalog, base), base));

  const set = (id: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id], ...patch } }));

  async function save() {
    if (saving || !base || !next || clashes.size > 0) return;
    setSaving(true);
    setStatus("Rebuilding your stats…");
    try {
      const res = await fetcher("/api/projects", {
        method: "POST",
        headers: { "content-type": "application/json", ...launchHeaders() },
        body: JSON.stringify(next),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.data?.ok) throw new Error(json.error ?? `The server answered ${res.status}.`);
      onSettings(carryShareSettings(settings, renamesBetween(catalog, base, next)));
      setStatus("Saved. Loading your new cards…");
      onSaved();
    } catch (err) {
      setStatus(`Couldn't save: ${err instanceof Error ? err.message : String(err)}`);
      setSaving(false);
    }
  }

  return (
    <div className="projects" role="dialog" aria-modal="true" aria-labelledby="projects-title" tabIndex={-1} ref={dialog}>
      <header className="projects-head">
        <div>
          <h2 id="projects-title">Your projects</h2>
          {load.state === "ready" && catalog.length > 0 && (
            <p className="projects-intro">
              Name each project the way you say it, merge copies of the same project, and hide any you&rsquo;d rather leave
              out. Saving updates your montage.
            </p>
          )}
        </div>
        <button type="button" className="ctl" onClick={onClose} disabled={saving}>
          Close
        </button>
      </header>

      <div className="projects-body">
        {load.state === "loading" && <p className="projects-note">Loading your projects…</p>}
        {load.state === "error" && (
          <p className="projects-note projects-error" role="alert">
            Couldn&rsquo;t load your projects: {load.message}
          </p>
        )}
        {load.state === "ready" && catalog.length === 0 && (
          <p className="projects-note">No projects found on this computer yet.</p>
        )}
        {load.state === "ready" && catalog.length > 0 && (
          <fieldset className="projects-fields" disabled={saving}>
            <legend className="sr-only">Projects</legend>
            <ul className="projects-list">
              {rows.map((p) => {
                const d = drafts[p.id];
                const merged = Boolean(d.mergeInto);
                const label = shownName(p.id);
                const counts = [plural(p.sessions, "session"), ...(p.commits > 0 ? [plural(p.commits, "commit")] : [])].join(
                  " · ",
                );
                const last = date(p.lastActive);
                const targets = rows.filter((o) => o.id !== p.id && (!drafts[o.id].mergeInto || o.id === d.mergeInto));
                const errId = `projects-err-${p.id}`;
                const clash = clashes.has(p.id);
                return (
                  <li key={p.id} className="projects-row" data-off={merged || d.hidden || undefined}>
                    <div className="projects-name">
                      {merged ? (
                        <p className="projects-merged">
                          <span className="projects-folder-name">{p.folderName}</span> counts as{" "}
                          <b>{resolved?.get(p.id)?.name ?? shownName(d.mergeInto)}</b>
                        </p>
                      ) : (
                        <input
                          type="text"
                          aria-label={`Name for ${p.folderName}`}
                          aria-invalid={clash || undefined}
                          aria-describedby={clash ? errId : undefined}
                          placeholder={stored.get(p.id)}
                          maxLength={NAME_MAX}
                          value={d.name}
                          onChange={(e) => set(p.id, { name: e.target.value })}
                        />
                      )}
                      {clash && (
                        <p className="projects-problem" id={errId} role="alert">
                          Another project is also called {label}. Rename one, or merge them.
                        </p>
                      )}
                    </div>

                    <div className="projects-meta">
                      <p>
                        {counts}
                        {last && <span className="projects-last"> · last active {last}</span>}
                      </p>
                      <p className="projects-folder">
                        {shortFolder(p.id)}
                        {!p.exists && <span className="projects-tag">folder deleted</span>}
                      </p>
                    </div>

                    <div className="projects-actions">
                      {merged ? (
                        <button type="button" className="projects-undo" onClick={() => set(p.id, { mergeInto: "" })}>
                          Undo merge
                        </button>
                      ) : (
                        <select
                          aria-label={`Merge ${label} into another project`}
                          value=""
                          onChange={(e) => e.target.value && set(p.id, { mergeInto: e.target.value })}
                          disabled={targets.length === 0}
                        >
                          <option value="">Merge into…</option>
                          {targets.map((o) => (
                            <option key={o.id} value={o.id}>
                              {shownName(o.id)}
                              {drafts[o.id].hidden ? " (hidden)" : ""}
                            </option>
                          ))}
                        </select>
                      )}
                      {!merged &&
                        (d.hidden ? (
                          <button type="button" className="projects-undo" onClick={() => set(p.id, { hidden: false })}>
                            Undo hide
                          </button>
                        ) : (
                          <label className="projects-switch">
                            <input
                              type="checkbox"
                              role="switch"
                              aria-label={`Hide ${label}`}
                              checked={d.hidden}
                              onChange={(e) => set(p.id, { hidden: e.target.checked })}
                            />
                            <span>Hide</span>
                          </label>
                        ))}
                    </div>
                    {wasHidden(p.id) && (
                      <p className="projects-state">
                        Its sessions weren&rsquo;t read while it was hidden. After saving, run ingest again to bring it into your
                        story cards.
                      </p>
                    )}
                    {d.hidden && !merged && <p className="projects-state">Hidden: left out of every card.</p>}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}
      </div>

      <footer className="projects-foot">
        {load.state === "ready" && catalog.length > 0 && (
          <button type="button" className="ctl ctl-save" onClick={save}
            disabled={!changed || clashes.size > 0}
            aria-disabled={saving || undefined}
            aria-busy={saving || undefined}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        )}
        {clashes.size > 0 && <p className="projects-note">Two projects share a name. Rename one, or merge them, to save.</p>}
        <p role="status" className="projects-status">
          {status}
        </p>
      </footer>
    </div>
  );
}
