// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleStats } from "@/app/montage/sample-stats";
import { buildCards } from "@/components/montage/cards";
import type { Exporter } from "@/lib/share/browser-export";
import type { Stats } from "@/lib/stats";
import { codenamesFor } from "@/lib/share/codenames";
import * as names from "@/lib/share/names";
import { DEFAULT_SETTINGS, type ShareSettings } from "@/lib/share/settings";
import { ShareScreen } from "./ShareScreen";

// Lets one test force the final leak check to find something the swapper missed.
vi.mock("@/lib/share/names", async (orig) => {
  const real = await orig<typeof import("@/lib/share/names")>();
  return { ...real, findLeaks: vi.fn(real.findLeaks) };
});

function fakeExporter(over: Partial<Exporter> = {}): Exporter {
  return {
    canMp4: vi.fn(async () => true),
    capture: vi.fn(async () => document.createElement("canvas")),
    gif: vi.fn(async () => ({ bytes: new Uint8Array([1]), overTarget: false })),
    mp4: vi.fn(async () => new Uint8Array([1])),
    download: vi.fn(),
    ...over,
  };
}

const answer = (blocked: (n: string) => boolean) =>
  vi.fn(async (_url: unknown, init?: { body?: string }) =>
    Response.json({ data: { blocked: (JSON.parse(init?.body ?? "{}").nicknames as string[]).map(blocked) } }),
  );

function setup(
  settings: ShareSettings = DEFAULT_SETTINGS,
  exporter = fakeExporter(),
  stats: Stats = sampleStats,
  fetcher: unknown = answer(() => false),
) {
  const onSettings = vi.fn();
  const onClose = vi.fn();
  const { unmount } = render(
    <ShareScreen stats={stats} story={[]} label="2026" settings={settings} onSettings={onSettings} onClose={onClose} exporter={exporter} fetcher={fetcher as typeof fetch} />,
  );
  return { onSettings, onClose, exporter, unmount };
}

const titles = buildCards(sampleStats, []).map((c) => c.title);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ShareScreen nickname check", () => {
  const name = sampleStats.projects[0].project;
  const mine = { excluded: [], hidden: [name], nicknames: { [name]: "Flenwick Fan" } };

  it("shows a blocked nickname as a problem and disables saving", async () => {
    const fetcher = answer((n) => /flenwick/i.test(n));
    setup(mine, fakeExporter(), sampleStats, fetcher);
    expect(await screen.findByText("This nickname contains a word on your private list.")).toBeTruthy();
    const box = screen.getByRole("textbox", { name: `Nickname for ${name}` });
    expect(box.getAttribute("aria-invalid")).toBe("true");
    for (const b of ["Save GIF", "Save images"]) expect(screen.getByRole("button", { name: b })).toHaveProperty("disabled", true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetcher.mock.calls[0][1]!.body!)).toEqual({ nicknames: ["Flenwick Fan"] });
  });

  it("blocks saving while the check is pending, then allows it", async () => {
    let release: () => void = () => {};
    const fetcher = vi.fn(
      () => new Promise<Response>((r) => (release = () => r(Response.json({ data: { blocked: [false] } })))),
    );
    setup(mine, fakeExporter(), sampleStats, fetcher);
    expect(screen.getByRole("button", { name: "Save images" })).toHaveProperty("disabled", true);
    expect(screen.getByText(/Checking this nickname/)).toBeTruthy();
    release();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save images" })).toHaveProperty("disabled", false));
  });

  it.each([
    ["a network failure", () => Promise.reject(new Error("offline"))],
    ["a 500", async () => Response.json({ error: "no" }, { status: 500 })],
    ["a malformed answer", async () => Response.json({ data: { blocked: [] } })],
  ])("fails closed on %s", async (_label, fetcher) => {
    setup(mine, fakeExporter(), sampleStats, vi.fn(fetcher));
    expect(await screen.findByText(/Couldn't check this nickname/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save images" })).toHaveProperty("disabled", true);
  });

  it("does not check nicknames on the made-up sample data, so a fresh install with no terms file can try it", () => {
    const fetcher = answer(() => true);
    render(
      <ShareScreen stats={sampleStats} story={[]} label="2026" settings={mine} onSettings={vi.fn()} onClose={vi.fn()} exporter={fakeExporter()} fetcher={fetcher as unknown as typeof fetch} sample />,
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save images" })).toHaveProperty("disabled", false);
  });

  it("does not ask about codenames", () => {
    const fetcher = answer(() => false);
    setup({ excluded: [], hidden: [name], nicknames: {} }, fakeExporter(), sampleStats, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("ShareScreen", () => {
  it("unticking a card records it as excluded", async () => {
    const { onSettings } = setup();
    await userEvent.click(screen.getByRole("checkbox", { name: /the tally/i }));
    expect(onSettings).toHaveBeenCalledWith(expect.objectContaining({ excluded: ["totals"] }));
  });

  it("says plainly that ticking a name hides it", () => {
    const name = sampleStats.projects[0].project;
    setup();
    expect(screen.getByRole("heading", { name: "Hide project names" })).toBeTruthy();
    const row = screen.getByRole("checkbox", { name: `Hide ${name}` }).closest("label")!;
    expect(row.textContent).toBe(`Hide${name}`);
  });

  it("hiding a project records it", async () => {
    const name = sampleStats.projects[0].project;
    const { onSettings } = setup();
    await userEvent.click(screen.getByRole("checkbox", { name: `Hide ${name}` }));
    expect(onSettings).toHaveBeenCalledWith(expect.objectContaining({ hidden: [name] }));
  });

  it("a hidden project's nickname box offers its codename", () => {
    const name = sampleStats.projects[0].project;
    setup({ excluded: [], hidden: [name], nicknames: {} });
    const codes = codenamesFor(names.namedProjects(sampleStats, []));
    expect(screen.getByRole("textbox", { name: `Nickname for ${name}` }).getAttribute("placeholder")).toBe(codes.get(name));
  });

  it("disables saving with no cards picked", () => {
    const all = buildCards(sampleStats, []).map((c) => c.id);
    setup({ ...DEFAULT_SETTINGS, excluded: all });
    expect(screen.getByRole("button", { name: "Save GIF" })).toHaveProperty("disabled", true);
    expect(screen.getByText("Pick at least one card")).toBeTruthy();
  });

  it("disables saving while a nickname has a problem", () => {
    const [a, b] = sampleStats.projects;
    setup({ excluded: [], hidden: [a.project, b.project], nicknames: { [a.project]: "Same", [b.project]: "same" } });
    expect(screen.getByRole("button", { name: "Save GIF" })).toHaveProperty("disabled", true);
    expect(screen.getByText(/Same nickname as/)).toBeTruthy();
  });

  it("disables MP4 with an explanation when the browser can't encode video", async () => {
    setup(DEFAULT_SETTINGS, fakeExporter({ canMp4: vi.fn(async () => false) }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save MP4" })).toHaveProperty("disabled", true));
    expect(screen.getByText(/can't make videos/)).toBeTruthy();
  });

  it("keeps MP4 disabled, without the no-video note, until the browser check answers", () => {
    setup(DEFAULT_SETTINGS, fakeExporter({ canMp4: vi.fn(() => new Promise<boolean>(() => {})) }));
    expect(screen.getByRole("button", { name: "Save MP4" })).toHaveProperty("disabled", true);
    expect(screen.queryByText(/can't make videos/)).toBeNull();
  });

  it("a hidden name that isn't in this data doesn't block saving", async () => {
    // e.g. a real project hidden earlier, carried into ?sample=1 by the shared settings key.
    const name = sampleStats.projects[0].project;
    const { exporter } = setup({ excluded: [], hidden: [name, "Tally"], nicknames: { [name]: "Tally Ho" } });
    expect(screen.queryByText(/hidden project's real name/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save GIF" }));
    await waitFor(() => expect(exporter.download).toHaveBeenCalled());
  });

  it("saves a GIF with a dated file name", async () => {
    const { exporter } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Save GIF" }));
    await waitFor(() => expect(exporter.download).toHaveBeenCalled());
    expect(vi.mocked(exporter.download).mock.calls[0][1]).toMatch(/^cahoots-\d{4}-\d{2}-\d{2}\.gif$/);
  });

  it("cancel stops an export, saves nothing, and a later export still works", async () => {
    let release: () => void = () => {};
    const gif = vi
      .fn()
      .mockImplementationOnce(
        (_c: unknown, _s: unknown, o: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            release = () => reject(new DOMException("Export cancelled", "AbortError"));
            o.signal.addEventListener("abort", () => release());
          }),
      )
      .mockResolvedValueOnce({ bytes: new Uint8Array([1]), overTarget: false });
    const { exporter } = setup(DEFAULT_SETTINGS, fakeExporter({ gif }));
    await userEvent.click(screen.getByRole("button", { name: "Save GIF" }));
    // Cancel mid-encode, not during the capture pause before it.
    await waitFor(() => expect(gif).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Cancelled. Nothing was saved.")).toBeTruthy();
    expect(exporter.download).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Save GIF" }));
    await waitFor(() => expect(exporter.download).toHaveBeenCalledTimes(1));
  });

  it("locks the card and name choices while an export runs, and unlocks them after", async () => {
    const name = sampleStats.projects[0].project;
    let finish: () => void = () => {};
    const gif = vi.fn(
      () => new Promise<{ bytes: Uint8Array; overTarget: boolean }>((resolve) => (finish = () => resolve({ bytes: new Uint8Array([1]), overTarget: false }))),
    );
    setup({ excluded: [], hidden: [name], nicknames: {} }, fakeExporter({ gif }));
    const inputs = () => [
      screen.getByRole("checkbox", { name: /the tally/i }),
      screen.getByRole("checkbox", { name: `Hide ${name}` }),
      screen.getByRole("textbox", { name: `Nickname for ${name}` }),
    ];
    await userEvent.click(screen.getByRole("button", { name: "Save GIF" }));
    await waitFor(() => expect(gif).toHaveBeenCalled());
    // A disabled fieldset disables its inputs without setting their own disabled attribute.
    for (const el of inputs()) expect(el.matches(":disabled")).toBe(true);
    finish();
    expect(await screen.findByText("Saved your GIF.")).toBeTruthy();
    for (const el of inputs()) expect(el.matches(":disabled")).toBe(false);
  });

  it("cancels a running export when the panel goes away", async () => {
    let signal: AbortSignal | undefined;
    const gif = vi.fn((_c: unknown, _s: unknown, o?: { signal?: AbortSignal }) => {
      signal = o?.signal;
      return new Promise<never>(() => {});
    });
    const { unmount } = setup(DEFAULT_SETTINGS, fakeExporter({ gif }));
    await userEvent.click(screen.getByRole("button", { name: "Save GIF" }));
    await waitFor(() => expect(gif).toHaveBeenCalled());
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("the final leak check stops a save and names the project and the card", async () => {
    const name = sampleStats.projects[0].project;
    const { exporter } = setup({ excluded: [], hidden: [name], nicknames: {} });
    // Set after render, so only the pre-save check sees it (nickname checks use findLeaks too).
    vi.mocked(names.findLeaks).mockReturnValueOnce([name]);
    await userEvent.click(screen.getByRole("button", { name: "Save GIF" }));
    expect(
      await screen.findByText(`Stopped: ${name} still appears on ${titles[0]}. Untick that card or change the nickname. Nothing was saved.`),
    ).toBeTruthy();
    expect(exporter.capture).not.toHaveBeenCalled();
    expect(exporter.gif).not.toHaveBeenCalled();
    expect(exporter.download).not.toHaveBeenCalled();
  });

  it("names the card a real leak is on, and saves nothing", async () => {
    // A hidden project's old folder name is never swapped, so the last check must catch it.
    const name = sampleStats.projects[0].project;
    const stats = { ...sampleStats, topTools: [{ name: "zz-legacy", count: 99_999 }, ...sampleStats.topTools] };
    const onClose = vi.fn();
    const exporter = fakeExporter();
    render(
      <ShareScreen
        stats={stats}
        story={[]}
        label="2026"
        settings={{ excluded: [], hidden: [name], nicknames: {} }}
        onSettings={vi.fn()}
        onClose={onClose}
        exporter={exporter}
        spellings={{ [name]: ["zz-legacy"] }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save images" }));
    expect(
      await screen.findByText(`Stopped: zz-legacy still appears on Top tools. Untick that card or change the nickname. Nothing was saved.`),
    ).toBeTruthy();
    expect(exporter.capture).not.toHaveBeenCalled();
    expect(exporter.download).not.toHaveBeenCalled();
  });

  it("swaps a hidden project's name in a tool name too, and saves", async () => {
    const name = sampleStats.projects[0].project;
    const stats = { ...sampleStats, topTools: [{ name, count: 99_999 }, ...sampleStats.topTools] };
    const { exporter } = setup({ excluded: [], hidden: [name], nicknames: {} }, fakeExporter(), stats);
    await userEvent.click(screen.getByRole("button", { name: "Save GIF" }));
    await waitFor(() => expect(exporter.download).toHaveBeenCalled());
  });

  it("saves every ticked card as its own numbered image, one download at a time", async () => {
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(new Blob(["x"], { type: "image/png" })));
    const times: number[] = [];
    const exporter = fakeExporter({ download: vi.fn(() => void times.push(Date.now())) });
    setup(DEFAULT_SETTINGS, exporter);
    await userEvent.click(screen.getByRole("button", { name: "Save images" }));
    await waitFor(() => expect(exporter.download).toHaveBeenCalledTimes(titles.length), { timeout: 8000 });
    const files = vi.mocked(exporter.download).mock.calls.map((c) => c[1]);
    expect(new Set(files).size).toBe(titles.length);
    expect(files[0]).toMatch(/^cahoots-01-/);
    expect(files.at(-1)).toMatch(new RegExp(`^cahoots-${String(titles.length).padStart(2, "0")}-`));
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(200);
    toBlob.mockRestore();
  }, 15000);

  it("Escape closes the panel", async () => {
    const { onClose } = setup();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
});
