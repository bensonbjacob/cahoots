// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunProgress, SetupStatus } from "@/lib/setup/contract";
import { SetupFlow } from "./SetupFlow";

function status(over: Partial<SetupStatus> = {}): SetupStatus {
  return {
    history: { sessions: 120, sessionsSince: "2026-10-24", sessionsUntil: "2026-11-23", retentionDays: null },
    terms: { state: "missing", count: 0 },
    key: { present: false, source: null },
    settings: { model: "claude-sonnet-5-5", range: "year", noPrivateTerms: false },
    data: { stats: false },
    complete: false,
    ...over,
  };
}
const idle: RunProgress = { state: "idle", startedAt: null, finishedAt: null, steps: [] };
const run = (state: RunProgress["state"], steps: RunProgress["steps"]): RunProgress => ({
  state,
  startedAt: "2026-11-23T10:00:00Z",
  finishedAt: state === "running" ? null : "2026-11-23T10:05:00Z",
  steps,
});

type Handler = (body: unknown) => { status?: number; body: unknown };
let routes: Record<string, Handler>;
let calls: { key: string; body: unknown }[];

beforeEach(() => {
  calls = [];
  routes = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      const body = init?.body ? JSON.parse(init.body) : undefined;
      calls.push({ key, body });
      const h = routes[key];
      if (!h) return new Response(JSON.stringify({ error: `unmocked ${key}` }), { status: 500 });
      const r = h(body);
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function base(s = status(), runState: RunProgress = idle) {
  routes["GET /api/setup/status"] = () => ({ body: { data: s } });
  routes["GET /api/setup/run"] = () => ({ body: { data: runState } });
  routes["GET /api/setup/terms"] = () => ({ body: { data: { count: 1, terms: ["Acme Corp"] } } });
  routes["POST /api/setup/settings"] = (b) => ({ body: { data: { ...s.settings, ...(b as object) } } });
  routes["POST /api/setup/terms"] = () => ({ body: { data: { count: 1 } } });
}
const click = (name: RegExp | string) => userEvent.click(screen.getByRole("button", { name }));
const bodyOf = (key: string) => calls.filter((c) => c.key === key).map((c) => c.body);

async function toKey(user = userEvent.setup()) {
  await screen.findByRole("heading", { name: /stack of cards/i });
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { name: /never show up/i });
  await user.click(screen.getByRole("button", { name: "I have nothing to add" }));
  await user.click(await screen.findByRole("button", { name: "Skip anyway" }));
  await screen.findByRole("heading", { name: /want story cards/i });
  return user;
}

describe("Setup flow", () => {
  it("shows what is on disk and the retention note", async () => {
    base();
    render(<SetupFlow />);
    expect(await screen.findByText(/Found 120 sessions, going back to 24 October 2026/)).toBeTruthy();
    expect(screen.getByText(/cleanupPeriodDays/)).toBeTruthy();
    expect(screen.getByText("1 of 5")).toBeTruthy();
    expect(screen.getByText(/Sessions only go back to 24 October 2026/)).toBeTruthy();
  });

  it("says so when there are no sessions", async () => {
    base(status({ history: { sessions: 0, sessionsSince: null, sessionsUntil: null, retentionDays: 365 } }));
    render(<SetupFlow />);
    expect(await screen.findByText(/No Claude Code sessions found/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "look at the sample cards" }).getAttribute("href")).toBe("/montage?sample=1");
    expect(screen.queryByText(/cleanupPeriodDays/)).toBeNull();
  });

  it("saves the chosen range", async () => {
    base();
    render(<SetupFlow />);
    await screen.findByText(/Found 120/);
    await userEvent.click(screen.getByRole("radio", { name: "Last 30 days" }));
    await waitFor(() => expect(bodyOf("POST /api/setup/settings")).toEqual([{ range: "month" }]));
    expect((screen.getByRole("radio", { name: "Last 30 days" }) as HTMLInputElement).checked).toBe(true);
  });

  it("saves terms, prefilled from the server", async () => {
    base();
    render(<SetupFlow />);
    await screen.findByText(/Found 120/);
    await click("Continue");
    const box = (await screen.findByLabelText("One per line")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("Acme Corp"));
    await userEvent.type(box, "{enter}Elm Street");
    await click("Save and continue");
    await screen.findByRole("heading", { name: /want story cards/i });
    expect(bodyOf("POST /api/setup/terms")).toEqual([{ terms: ["Acme Corp", "Elm Street"] }]);
  });

  it("says what leaves the machine and asks for your own name", async () => {
    base();
    render(<SetupFlow />);
    await screen.findByText(/Found 120/);
    await click("Continue");
    await screen.findByLabelText("One per line");
    expect(screen.getByText(/short excerpts/i).textContent).toMatch(/Anthropic/);
    expect(screen.getByText(/Start with your own name/i)).toBeTruthy();
  });

  it("makes skipping a deliberate second step that restates the risk", async () => {
    base();
    render(<SetupFlow />);
    await screen.findByText(/Found 120/);
    await click("Continue");
    await screen.findByLabelText("One per line");
    await click("I have nothing to add");
    expect(bodyOf("POST /api/setup/terms")).toEqual([]);
    const warn = await screen.findByRole("alertdialog");
    expect(warn.textContent).toMatch(/your name/i);
    expect(warn.textContent).toMatch(/Anthropic/);
    await click("Go back and add names");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(bodyOf("POST /api/setup/terms")).toEqual([]);
  });

  it("saves the skip only after confirming, and shows a server error", async () => {
    base();
    routes["POST /api/setup/terms"] = () => ({ status: 400, body: { error: "Terms need two letters." } });
    render(<SetupFlow />);
    await screen.findByText(/Found 120/);
    await click("Continue");
    await screen.findByLabelText("One per line");
    await click("I have nothing to add");
    await click("Skip anyway");
    expect((await screen.findByRole("alert")).textContent).toBe("Terms need two letters.");
    routes["POST /api/setup/terms"] = () => ({ body: { data: { count: 0 } } });
    await click("Skip anyway");
    await screen.findByRole("heading", { name: /want story cards/i });
    expect(bodyOf("POST /api/setup/terms")).toEqual([{ none: true }, { none: true }]);
  });

  it("saves a key, clears the input, then asks for the model", async () => {
    base();
    routes["POST /api/setup/key"] = () => ({ body: { data: { source: "keychain" } } });
    render(<SetupFlow />);
    const user = await toKey();
    const input = screen.getByLabelText("Anthropic API key") as HTMLInputElement;
    expect(input.type).toBe("password");
    await user.type(input, "sk-test-123");
    await user.click(screen.getByRole("button", { name: "Check and save key" }));
    await screen.findByRole("heading", { name: /who writes/i });
    expect(bodyOf("POST /api/setup/key")).toEqual([{ key: "sk-test-123" }]);
    expect(document.body.textContent).not.toContain("sk-test-123");
    expect(document.querySelector("input[type=password]")).toBeNull();
  });

  it("shows why a key was rejected and keeps the step", async () => {
    base();
    routes["POST /api/setup/key"] = () => ({ status: 400, body: { error: "Anthropic did not accept that key." } });
    render(<SetupFlow />);
    const user = await toKey();
    await user.type(screen.getByLabelText("Anthropic API key"), "bad");
    await user.click(screen.getByRole("button", { name: "Check and save key" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Anthropic did not accept that key.");
    expect(screen.getByRole("heading", { name: /want story cards/i })).toBeTruthy();
  });

  it("recognises an existing key", async () => {
    base(status({ key: { present: true, source: "keychain" } }));
    render(<SetupFlow />);
    await toKey();
    expect(screen.getByText(/A key is already set up \(in this Mac's Keychain\)/)).toBeTruthy();
    expect(screen.queryByLabelText("Anthropic API key")).toBeNull();
    await click("Replace key");
    expect(screen.getByLabelText("Anthropic API key")).toBeTruthy();
  });

  it("skips the model step without a key and starts the run", async () => {
    base();
    routes["POST /api/setup/run"] = () => ({ body: { data: run("running", [{ id: "stats", state: "running" }]) } });
    render(<SetupFlow />);
    const user = await toKey();
    await user.click(screen.getByRole("button", { name: "Skip: number cards only" }));
    await screen.findByRole("heading", { name: /building your cards/i });
    expect(screen.queryByRole("heading", { name: /who writes/i })).toBeNull();
    expect(screen.getByText(/another minute or two/)).toBeTruthy();
    expect(screen.getByText("5 of 5")).toBeTruthy();
    expect(bodyOf("POST /api/setup/run").length).toBe(1);
  });

  it("saves the model, then polls to done", async () => {
    base(status({ key: { present: true, source: "file" } }));
    let polls = 0;
    routes["POST /api/setup/run"] = () => ({ body: { data: run("running", [{ id: "stats", state: "running" }]) } });
    render(<SetupFlow />);
    const user = await toKey();
    await user.click(screen.getByRole("button", { name: "Continue with this key" }));
    await screen.findByRole("heading", { name: /who writes/i });
    expect((screen.getByRole("radio", { name: /^Sonnet/ }) as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole("radio", { name: /^Haiku/ }));
    routes["GET /api/setup/run"] = () => {
      polls++;
      return {
        body: {
          data:
            polls < 2
              ? run("running", [
                  { id: "stats", state: "running", detail: "Counting commits" },
                ])
              : run("done", [
                  { id: "stats", state: "done" },
                  { id: "cards", state: "done", done: 5, total: 5 },
                ]),
        },
      };
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await user.click(screen.getByRole("button", { name: "Use this model" }));
    expect(bodyOf("POST /api/setup/settings")).toContainEqual({ model: "claude-haiku-5-5" });
    await screen.findByRole("heading", { name: /building your cards/i });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(await screen.findByText(/Counting commits/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    const link = await screen.findByRole("link", { name: "Open your cards" });
    expect(link.getAttribute("href")).toBe("/montage");
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("shows the fix for a failed step and retries", async () => {
    base();
    const failed = run("failed", [
      { id: "stats", state: "failed", error: { message: "Docker is not running.", fix: "Start Docker Desktop.", command: "open -a Docker" } },
    ]);
    routes["POST /api/setup/run"] = () => ({ body: { data: failed } });
    render(<SetupFlow />);
    const user = await toKey();
    await user.click(screen.getByRole("button", { name: "Skip: number cards only" }));
    expect(await screen.findByText("Docker is not running.")).toBeTruthy();
    expect(screen.getByText("Start Docker Desktop.")).toBeTruthy();
    expect(screen.getByText("open -a Docker")).toBeTruthy();
    routes["POST /api/setup/run"] = () => ({ body: { data: run("running", [{ id: "stats", state: "running" }]) } });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Docker is not running.")).toBeNull());
    expect(bodyOf("POST /api/setup/run").length).toBe(2);
  });

  it("jumps to progress when a run is already going, without starting another", async () => {
    base(status(), run("running", [{ id: "stats", state: "running", detail: "Counting" }]));
    render(<SetupFlow />);
    await screen.findByRole("heading", { name: /building your cards/i });
    expect(screen.getByText("Counting")).toBeTruthy();
    expect(bodyOf("POST /api/setup/run")).toEqual([]);
  });

  it("cancels a running run", async () => {
    base(status(), run("running", [{ id: "stats", state: "running" }]));
    routes["DELETE /api/setup/run"] = () => {
      routes["GET /api/setup/run"] = () => ({ body: { data: run("cancelled", [{ id: "stats", state: "skipped" }]) } });
      return { body: { data: null } };
    };
    render(<SetupFlow />);
    await screen.findByRole("heading", { name: /building your cards/i });
    await click("Cancel");
    await screen.findByRole("button", { name: "Try again" });
    expect(calls.some((c) => c.key === "DELETE /api/setup/run")).toBe(true);
  });
});
