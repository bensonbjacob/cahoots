// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunProgress, SetupStatus } from "@/lib/setup/contract";
import { SetupFlow } from "./SetupFlow";

const status = (key = { present: false, source: null } as SetupStatus["key"]): SetupStatus => ({
  history: { sessions: 120, sessionsSince: "2026-10-24", sessionsUntil: "2026-11-23", retentionDays: null },
  terms: { state: "missing", count: 0 },
  key,
  settings: { model: "claude-sonnet-5-5", range: "year", noPrivateTerms: false },
  data: { stats: false },
  complete: false,
});
const idle: RunProgress = { state: "idle", startedAt: null, finishedAt: null, steps: [] };
const run = (state: RunProgress["state"], steps: RunProgress["steps"]): RunProgress => ({
  state,
  startedAt: "2026-11-23T10:00:00Z",
  finishedAt: null,
  steps,
});
const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });

let handler: (key: string) => Promise<Response> | Response;
let seen: string[];
beforeEach(() => {
  seen = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string }) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      seen.push(key);
      return handler(key);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function routes(s: SetupStatus, runState: RunProgress) {
  return (key: string) => {
    if (key === "GET /api/setup/status") return ok(s);
    if (key === "GET /api/setup/run") return ok(runState);
    if (key === "GET /api/setup/terms") return ok({ count: 0, terms: [] });
    if (key === "POST /api/setup/terms") return ok({ count: 0 });
    return new Response(JSON.stringify({ error: `unmocked ${key}` }), { status: 500 });
  };
}

describe("setup accessibility", () => {
  it("moves focus to the new step's heading, but not on first load", async () => {
    handler = routes(status(), idle);
    const user = userEvent.setup();
    render(<SetupFlow />);
    const first = await screen.findByRole("heading", { name: /stack of cards/i });
    expect(document.activeElement).toBe(document.body);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    const terms = await screen.findByRole("heading", { name: /never show up/i });
    expect(terms.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(terms);
    expect(first.isConnected).toBe(false);
    await user.click(screen.getByRole("button", { name: "I have nothing to add" }));
    const warn = await screen.findByRole("alertdialog");
    expect(warn.getAttribute("aria-labelledby")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Go back and add names" }));
    await user.click(screen.getByRole("button", { name: "Skip anyway" }));
    expect(document.activeElement).toBe(await screen.findByRole("heading", { name: /want story cards/i }));
  });

  it("focuses the key input after Replace key", async () => {
    handler = routes(status({ present: true, source: "keychain" }), idle);
    const user = userEvent.setup();
    render(<SetupFlow />);
    await screen.findByRole("heading", { name: /stack of cards/i });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "I have nothing to add" }));
    await user.click(await screen.findByRole("button", { name: "Skip anyway" }));
    await user.click(await screen.findByRole("button", { name: "Replace key" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Anthropic API key"));
  });

  it("gives the step counter visible text plus a hidden full phrase, not an aria-label", async () => {
    handler = routes(status(), idle);
    const { container } = render(<SetupFlow />);
    await screen.findByRole("heading", { name: /stack of cards/i });
    const count = container.querySelector(".setup-count") as HTMLElement;
    expect(count.hasAttribute("aria-label")).toBe(false);
    expect(count.textContent).toBe("Step 1 of 5, Welcome");
    expect(screen.getByText("1 of 5")).toBeTruthy();
  });
});

describe("setup field and focus details", () => {
  it("returns focus to the skip button when the skip confirmation is cancelled", async () => {
    handler = routes(status(), idle);
    const user = userEvent.setup();
    render(<SetupFlow />);
    await screen.findByRole("heading", { name: /stack of cards/i });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "I have nothing to add" }));
    await user.click(screen.getByRole("button", { name: "Go back and add names" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "I have nothing to add" }));
  });

  it("marks the terms field invalid and describes it with the error", async () => {
    const base = routes(status(), idle);
    handler = (key) => (key === "POST /api/setup/terms" ? new Response(JSON.stringify({ error: "Nope." }), { status: 400 }) : base(key));
    const user = userEvent.setup();
    render(<SetupFlow />);
    await screen.findByRole("heading", { name: /stack of cards/i });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    const field = await screen.findByLabelText("One per line");
    await waitFor(() => expect((field as HTMLTextAreaElement).disabled).toBe(false));
    await user.type(field, "Sam");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    const err = await screen.findByRole("alert");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe(err.id);
  });

  it("marks the key field invalid and describes it with the error", async () => {
    const base = routes(status(), idle);
    handler = (key) => (key === "POST /api/setup/key" ? new Response(JSON.stringify({ error: "Bad key." }), { status: 400 }) : base(key));
    const user = userEvent.setup();
    render(<SetupFlow />);
    await screen.findByRole("heading", { name: /stack of cards/i });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "I have nothing to add" }));
    await user.click(await screen.findByRole("button", { name: "Skip anyway" }));
    const field = await screen.findByLabelText("Anthropic API key");
    expect(field.getAttribute("aria-invalid")).toBeNull();
    await user.type(field, "sk-x");
    await user.click(screen.getByRole("button", { name: "Check and save key" }));
    const err = await screen.findByRole("alert");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe(err.id);
  });

  it("moves focus to the Open your cards link when the run finishes", async () => {
    let gets = 0;
    const base = routes(status(), idle);
    handler = (key) => {
      if (key === "GET /api/setup/run") {
        gets++;
        return ok(gets === 1 ? run("running", [{ id: "stats", state: "running" }]) : run("done", [{ id: "stats", state: "done" }]));
      }
      return base(key);
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<SetupFlow />);
    await screen.findByRole("heading", { name: /building your cards/i });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    const link = await screen.findByRole("link", { name: "Open your cards" });
    expect(document.activeElement).toBe(link);
  });
});

describe("progress step", () => {
  const running = (stats: Partial<RunProgress["steps"][number]> = {}) =>
    run("running", [
      { id: "stats", state: "running", ...stats },
    ]);

  it("announces through one status line, not the whole list", async () => {
    handler = routes(status(), running({ done: 1, total: 9 }));
    const { container } = render(<SetupFlow />);
    await screen.findByRole("heading", { name: /building your cards/i });
    expect(container.querySelector("ol[aria-live]")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Making your number cards: Working");
  });

  it("polls one request at a time and ignores a stale poll after cancel", async () => {
    let releasePoll!: (r: Response) => void;
    let gets = 0;
    let cancelled = false;
    const base = routes(status(), running());
    handler = (key) => {
      if (key === "DELETE /api/setup/run") {
        cancelled = true;
        return ok(null);
      }
      if (key === "GET /api/setup/run") {
        gets++;
        if (gets === 1) return ok(running()); // initial load
        if (gets === 2) return new Promise<Response>((r) => (releasePoll = r)); // slow poll
        return ok(run("cancelled", [{ id: "stats", state: "skipped" }]));
      }
      return base(key);
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<SetupFlow />);
    await screen.findByRole("heading", { name: /building your cards/i });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(gets).toBe(2);

    await act(async () => {
      screen.getByRole("button", { name: "Cancel" }).click();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(cancelled).toBe(true);
    await screen.findByRole("button", { name: "Try again" });
    await act(async () => {
      releasePoll(ok(running()));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    await waitFor(() => expect(gets).toBeGreaterThanOrEqual(3));
  });
});
