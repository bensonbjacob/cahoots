// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleStats } from "@/app/montage/sample-stats";
import type { Stats } from "@/lib/stats";
import { buildCards } from "./cards";
import { CardFrame } from "./CardFrame";
import { Montage } from "./Montage";
import type { StoryCard } from "./story";

const shot = vi.hoisted(() => ({ domToCanvas: vi.fn() }));
vi.mock("modern-screenshot", () => ({ domToCanvas: shot.domToCanvas }));

const png = new Blob(["png"], { type: "image/png" });
/** What domToCanvas hands back: only toBlob is used. */
const fakeCanvas = () => ({ toBlob: (done: (b: Blob | null) => void) => done(png) });

const story: StoryCard[] = [
  { kind: "hardest_bug", title: "The loop", body: "It kept looping.", source: "From 2 sessions in Copperline, Sep" },
];
const ids = buildCards(sampleStats, story).map((c) => c.id);
const titles = buildCards(sampleStats, story).map((c) => c.title);
const LAST = ids.length - 1;

function setup(stats: Stats = sampleStats) {
  const user = userEvent.setup();
  render(<Montage stats={stats} story={story} sample={false} />);
  return { user };
}

const card = () => screen.getByRole("group");
const position = () => Number(/^(\d+) of/.exec(card().getAttribute("aria-label")!)![1]) - 1;
const viewer = () => card().parentElement as HTMLDivElement;
const progress = () => [...viewer().querySelectorAll(".progress span")].map((s) => s.getAttribute("data-state"));

function key(k: string, init: KeyboardEventInit = {}, target: Element = document.body) {
  fireEvent.keyDown(target, { key: k, ...init });
}

function goTo(i: number) {
  fireEvent.click(screen.getAllByRole("button", { name: new RegExp(`^${i + 1}`) })[0]);
}

function pointer(x0: number, y0: number, x1: number, y1: number) {
  fireEvent.pointerDown(viewer(), { clientX: x0, clientY: y0 });
  fireEvent.pointerUp(viewer(), { clientX: x1, clientY: y1 });
}

/** Node's own webstorage global shadows jsdom's here, so give the page a working in-memory one. */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (k) => items.get(k) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (k) => void items.delete(k),
    setItem: (k, v) => void items.set(k, String(v)),
  };
}

beforeEach(() => {
  // Montage reads share settings; without this Node warns about its own localStorage on every render.
  vi.stubGlobal("localStorage", memoryStorage());
  shot.domToCanvas.mockReset();
  Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() }, configurable: true });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    left: 100, top: 0, width: 400, height: 700, right: 500, bottom: 700, x: 100, y: 0, toJSON: () => ({}),
  } as DOMRect);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Montage: keyboard", () => {
  it("starts on the first card", () => {
    setup();
    expect(card().getAttribute("aria-label")).toBe(`1 of ${ids.length}: ${titles[0]}`);
  });

  it.each(["ArrowRight", " "])("%j goes forward", (k) => {
    setup();
    key(k);
    expect(position()).toBe(1);
  });

  it.each(["ArrowLeft"])("%j goes back", (k) => {
    setup();
    goTo(3);
    key(k);
    expect(position()).toBe(2);
  });

  it.each(["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"])(
    "%s is left to the browser for scrolling",
    (k) => {
      setup();
      goTo(2);
      const e = new KeyboardEvent("keydown", { key: k, cancelable: true, bubbles: true });
      window.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
      expect(position()).toBe(2);
    },
  );

  it("prevents the default scroll for handled keys only", () => {
    setup();
    const handled = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true, bubbles: true });
    window.dispatchEvent(handled);
    expect(handled.defaultPrevented).toBe(true);
    const other = new KeyboardEvent("keydown", { key: "a", cancelable: true, bubbles: true });
    window.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
  });

  it.each([{ metaKey: true }, { ctrlKey: true }, { altKey: true }])("ignores keys with %o", (mod) => {
    setup();
    key("ArrowRight", mod);
    key("ArrowLeft", mod);
    expect(position()).toBe(0);
  });

  it("space does not advance when focus is on a button or link", () => {
    setup();
    key(" ", {}, screen.getByRole("button", { name: "Next" }));
    key(" ", {}, screen.getByRole("link", { name: "Cahoots" }));
    expect(position()).toBe(0);
  });

  it("arrows still work when focus is on a button", () => {
    setup();
    key("ArrowRight", {}, screen.getByRole("button", { name: "Save image" }));
    expect(position()).toBe(1);
  });

  it("clamps at both ends", () => {
    setup();
    key("ArrowLeft");
    expect(position()).toBe(0);
    goTo(LAST);
    key("ArrowRight");
    key(" ");
    expect(position()).toBe(LAST);
  });

  it("removes its key listener on unmount", () => {
    setup();
    cleanup();
    expect(() => key("ArrowRight")).not.toThrow();
  });
});

describe("Montage: pointer", () => {
  // The viewer spans x 100..500, so the back zone is x < 220.
  it("swipe left goes forward, swipe right goes back", () => {
    setup();
    pointer(400, 300, 300, 310);
    expect(position()).toBe(1);
    pointer(300, 300, 400, 290);
    expect(position()).toBe(0);
  });

  it("needs more than 40 px of horizontal travel to swipe", () => {
    setup();
    goTo(2);
    pointer(400, 300, 360, 300);
    expect(position()).toBe(2);
    pointer(400, 300, 359, 300);
    expect(position()).toBe(3);
  });

  it("treats mostly-vertical drags as neither swipe nor tap", () => {
    setup();
    pointer(400, 100, 350, 300);
    expect(position()).toBe(0);
  });

  it("ignores drags of 11-40 px", () => {
    setup();
    pointer(400, 300, 389, 300);
    pointer(400, 300, 400, 311);
    expect(position()).toBe(0);
  });

  it("taps on the left 30% go back and the rest go forward", () => {
    setup();
    goTo(2);
    pointer(219, 300, 219, 300);
    expect(position()).toBe(1);
    pointer(220, 300, 220, 300);
    expect(position()).toBe(2);
    pointer(490, 300, 495, 305);
    expect(position()).toBe(3);
  });

  it("clamps taps and swipes at both ends", () => {
    setup();
    pointer(110, 300, 110, 300);
    pointer(200, 300, 400, 300);
    expect(position()).toBe(0);
    goTo(LAST);
    pointer(450, 300, 450, 300);
    pointer(400, 300, 200, 300);
    expect(position()).toBe(LAST);
  });

  it("ignores a pointer up without a pointer down", () => {
    setup();
    fireEvent.pointerUp(viewer(), { clientX: 450, clientY: 300 });
    expect(position()).toBe(0);
  });
});

describe("Montage: accessibility", () => {
  it("has one h1", () => {
    setup();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your year in builds");
  });

  it("announces the card in a polite live region", () => {
    setup();
    const live = document.querySelector("[aria-live=polite]")!;
    expect(live.textContent).toBe(`Card 1 of ${ids.length}: ${titles[0]}`);
    key("ArrowRight");
    expect(live.textContent).toBe(`Card 2 of ${ids.length}: ${titles[1]}`);
  });

  it("keeps focus on Next at the last card", async () => {
    const { user } = setup();
    goTo(LAST);
    const next = screen.getByRole("button", { name: "Next" });
    next.focus();
    await user.click(next);
    expect(document.activeElement).toBe(next);
    expect(position()).toBe(LAST);
  });

  it("ignores right and middle clicks for tap navigation", () => {
    setup();
    fireEvent.pointerDown(viewer(), { clientX: 450, clientY: 300, button: 2 });
    fireEvent.pointerUp(viewer(), { clientX: 450, clientY: 300, button: 2 });
    fireEvent.pointerDown(viewer(), { clientX: 450, clientY: 300, button: 1 });
    fireEvent.pointerUp(viewer(), { clientX: 450, clientY: 300, button: 1 });
    expect(position()).toBe(0);
  });
});

describe("Montage: buttons, index and progress", () => {
  it("disables Back on the first card and Next on the last", async () => {
    const { user } = setup();
    expect(screen.getByRole("button", { name: "Back" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "Next" }).getAttribute("aria-disabled")).toBe("false");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(position()).toBe(1);
    goTo(LAST);
    expect(screen.getByRole("button", { name: "Next" }).getAttribute("aria-disabled")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(position()).toBe(LAST - 1);
  });

  it("the card index jumps to a card and marks it current", async () => {
    const { user } = setup();
    const nav = screen.getByRole("navigation", { name: "Cards" });
    const items = [...nav.querySelectorAll("button")];
    expect(items.map((b) => b.textContent)).toEqual(titles.map((t, i) => `${i + 1}${t}`));
    await user.click(items[4]);
    expect(position()).toBe(4);
    expect(items.map((b) => b.getAttribute("aria-current"))).toEqual(ids.map((_, i) => (i === 4 ? "step" : null)));
  });

  it("marks progress segments done, now and todo", () => {
    setup();
    expect(progress()).toEqual(ids.map((_, i) => (i === 0 ? "now" : "todo")));
    goTo(3);
    expect(progress()).toEqual(ids.map((_, i) => (i < 3 ? "done" : i === 3 ? "now" : "todo")));
    goTo(LAST);
    expect(progress()).toEqual(ids.map((_, i) => (i === LAST ? "now" : "done")));
  });

  it("hides the progress bar from assistive tech", () => {
    setup();
    expect(viewer().querySelector(".progress")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("records the direction of travel for the card animation", () => {
    setup();
    key("ArrowRight");
    key("ArrowRight");
    expect(card().dataset.dir).toBe("1");
    key("ArrowLeft");
    expect(card().dataset.dir).toBe("-1");
  });

  it("says Tap to start on the intro, the year from the stats after, and the sample flag only for samples", () => {
    setup();
    const total = String(ids.length).padStart(2, "0");
    expect(card().querySelector(".card-foot")?.textContent).toBe(`Tap to start01/${total}`);
    key("ArrowRight");
    expect(card().querySelector(".card-foot")?.textContent).toBe(`Cahoots · 202602/${total}`);
    expect(screen.queryByText(/Sample data/)).toBeNull();
    cleanup();
    render(<Montage stats={sampleStats} story={[]} sample />);
    expect(screen.getByText(/Sample data/)).toBeTruthy();
  });
});

describe("Montage: reduced motion", () => {
  const css = readFileSync(path.join(process.cwd(), "src/components/montage/montage.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );

  it("turns off every card animation when the user prefers reduced motion", () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?\})\s*\}/.exec(css);
    expect(reduced).not.toBeNull();
    const block = reduced![1];
    expect(block).toMatch(/animation:\s*none/);
    const covered = new Set(
      block
        .slice(0, block.indexOf("{"))
        .split(",")
        .map((s) => s.trim()),
    );
    const outside = css.replace(reduced![0], "");
    const animated = [...outside.matchAll(/([^{}]+)\{[^{}]*?\banimation:(?!\s*none)[^;]+;[^{}]*\}/g)].flatMap((m) =>
      m[1].split(",").map((s) => s.trim()),
    );
    expect(animated.length).toBeGreaterThan(0);
    for (const selector of animated) expect(covered).toContain(selector);
  });

  it("scales the AI story title and body by --story-fit so long copy fits the card", () => {
    for (const sel of ["story-title", "story-body"]) {
      const rule = new RegExp(`\\.${sel}\\s*\\{([^}]*)\\}`).exec(css);
      expect(rule?.[1], sel).toMatch(/font-size:\s*calc\(var\(--u\) \* [\d.]+ \* var\(--story-fit, 1\)\)/);
    }
  });

  // The global ring is currentColor; Save image's text is the page color, so its ring would vanish.
  it("gives Save image an ink focus ring that shows on the paper page", () => {
    const rule = /\.ctl-save:focus-visible\s*\{([^}]*)\}/.exec(css);
    expect(rule?.[1]).toMatch(/outline-color:\s*var\(--ink\)/);
  });

  // Zoom shrinks the viewport; a purely height-fitted card got smaller as the reader zoomed in.
  it("gives every card width a floor so zooming in makes card text bigger", () => {
    const widths = [...css.matchAll(/--card-w:\s*([^;]+);/g)].map((m) => m[1]);
    expect(widths.length).toBe(3);
    for (const w of widths) expect(w).toContain("var(--card-min)");
  });

  it("floors small card text on the montage but not on exports", () => {
    expect(/\.stage > \.viewer\s*\{[^}]*--min-text:\s*0\.75rem/.test(css)).toBe(true);
    expect(/\.card\[data-exporting\]\s*\{[^}]*--min-text:\s*0px/.test(css)).toBe(true);
    for (const sel of ["card-foot", "kicker", "story-source"]) {
      const rule = new RegExp(`\\.${sel}\\s*\\{([^}]*)\\}`).exec(css);
      expect(rule?.[1], sel).toMatch(/font-size:\s*max\(var\(--min-text, 0px\), calc\(var\(--u\)/);
    }
  });

  it("never hides the rails on narrow screens", () => {
    expect(css).not.toMatch(/\.rail\s*\{[^}]*display:\s*none/);
  });
});

describe("Montage: save image", () => {
  let clicked: HTMLAnchorElement[];

  beforeEach(() => {
    clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    URL.createObjectURL = vi.fn(() => "blob:card");
    URL.revokeObjectURL = vi.fn();
  });

  it("downloads the current card as cahoots-NN-id.png", async () => {
    shot.domToCanvas.mockResolvedValue(fakeCanvas());
    const { user } = setup();
    goTo(3);
    await user.click(screen.getByRole("button", { name: "Save image" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(`Saved cahoots-04-${ids[3]}.png`));
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe(`cahoots-04-${ids[3]}.png`);
    expect(clicked[0].download).toMatch(/^cahoots-\d{2}-[a-z0-9_-]+\.png$/);
    expect(clicked[0].href).toBe("blob:card");
    expect(URL.createObjectURL).toHaveBeenCalledWith(png);
  });

  it("pads to two digits and keeps two-digit numbers", async () => {
    shot.domToCanvas.mockResolvedValue(fakeCanvas());
    const { user } = setup();
    goTo(LAST);
    await user.click(screen.getByRole("button", { name: "Save image" }));
    await waitFor(() => expect(clicked).toHaveLength(1));
    expect(clicked[0].download).toBe(`cahoots-${String(LAST + 1).padStart(2, "0")}-outro.png`);
  });

  it("exports only the card: no progress bar, buttons or rails", async () => {
    let exported: HTMLElement | null = null;
    let flagDuring: string | undefined;
    shot.domToCanvas.mockImplementation(async (node: HTMLElement) => {
      exported = node;
      flagDuring = node.dataset.exporting;
      return fakeCanvas();
    });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Save image" }));
    await waitFor(() => expect(clicked).toHaveLength(1));
    const node = exported as unknown as HTMLElement;
    expect(node).toBe(card());
    expect(node.querySelector(".progress, button, nav, aside, .controls")).toBeNull();
    expect(flagDuring).toBe("true");
    expect(node.dataset.exporting).toBeUndefined();
  });

  it("scales the export to 1080 px wide from the layout size, not the zoomed rect", async () => {
    // Under page zoom 1.25 the rect is the zoomed size (mocked as 400 wide); offsetWidth is not.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(360);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(640);
    shot.domToCanvas.mockResolvedValue(fakeCanvas());
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Save image" }));
    await waitFor(() => expect(shot.domToCanvas).toHaveBeenCalled());
    const opts = shot.domToCanvas.mock.calls[0][1];
    expect(opts).toMatchObject({ width: 360, height: 640 });
    expect(opts.scale).toBeCloseTo(1080 / 360, 6);
    expect(Math.floor(opts.width * opts.scale)).toBe(1080);
    expect(Math.floor(opts.height * opts.scale)).toBe(1920);
  });

  it("uses the unrounded layout width, so the PNG is exactly 1080 x 1920", async () => {
    // offsetWidth rounds 365.625 up to 366, which made a 1080 x 1918 image at 1280 x 800.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(366);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(650);
    shot.domToCanvas.mockResolvedValue(fakeCanvas());
    const { user } = setup();
    card().style.width = "365.625px";
    await user.click(screen.getByRole("button", { name: "Save image" }));
    await waitFor(() => expect(shot.domToCanvas).toHaveBeenCalled());
    const opts = shot.domToCanvas.mock.calls[0][1];
    expect(opts).toMatchObject({ width: 365.625, height: 650 });
    expect(Math.floor(opts.width * opts.scale)).toBe(1080);
    expect(Math.floor(opts.height * opts.scale)).toBe(1920);
  });

  it("shows progress, blocks double saves, then re-enables the button", async () => {
    let finish!: (canvas: ReturnType<typeof fakeCanvas>) => void;
    shot.domToCanvas.mockImplementation(() => new Promise((r) => (finish = r)));
    const { user } = setup();
    const button = screen.getByRole("button", { name: "Save image" });
    await user.click(button);
    expect(screen.getByRole("status").textContent).toBe("Saving image…");
    expect(button.textContent).toBe("Saving…");
    expect(button).toHaveProperty("disabled", true);
    await waitFor(() => expect(shot.domToCanvas).toHaveBeenCalledTimes(1));
    fireEvent.click(button);
    finish(fakeCanvas());
    await waitFor(() => expect(button.textContent).toBe("Save image"));
    expect(shot.domToCanvas).toHaveBeenCalledTimes(1);
    expect(button).toHaveProperty("disabled", false);
  });

  it("reports an export error and cleans up", async () => {
    shot.domToCanvas.mockRejectedValue(new Error("canvas is tainted"));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Save image" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Couldn't save the image: canvas is tainted"),
    );
    expect(clicked).toHaveLength(0);
    expect(card().dataset.exporting).toBeUndefined();
    expect(screen.getByRole("button", { name: "Save image" })).toHaveProperty("disabled", false);
  });

  it("reports non-Error throws too", async () => {
    shot.domToCanvas.mockRejectedValue("boom");
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Save image" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Couldn't save the image: boom"));
  });

  it("clears the status when moving to another card", async () => {
    shot.domToCanvas.mockResolvedValue(fakeCanvas());
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Save image" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/^Saved/));
    key("ArrowRight");
    expect(screen.getByRole("status").textContent).toBe("");
  });
});

describe("hidden project names", () => {
  // The settings hook keeps one copy per page, so each test gets a fresh module.
  beforeEach(() => vi.resetModules());

  it("shows the nickname on the montage when a project is hidden", async () => {
    const name = sampleStats.projects[0].project;
    window.localStorage.setItem("cahoots.share.v1", JSON.stringify({ hidden: [name], nicknames: { [name]: "The client app" } }));
    const { Montage: FreshMontage } = await import("./Montage");
    render(<FreshMontage stats={sampleStats} story={[]} sample />);
    // Top projects is card 3 in the sample montage.
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(card().getAttribute("aria-label")).toBe("3 of 9: Top projects");
    expect(await screen.findAllByText("The client app")).not.toHaveLength(0);
    expect(screen.queryByText(name)).toBeNull();
  });

  it("Save image refuses a card that still shows a hidden name, and writes nothing", async () => {
    // A hidden project's old folder name is never swapped, so the last check must catch it.
    const name = sampleStats.projects[0].project;
    const stats = { ...sampleStats, topTools: [{ name: "zz-legacy", count: 99_999 }, ...sampleStats.topTools] };
    const names = { renames: [], hidden: [], spellings: { [name]: ["zz-legacy"] } };
    window.localStorage.setItem("cahoots.share.v1", JSON.stringify({ hidden: [name] }));
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { Montage: FreshMontage } = await import("./Montage");
    render(<FreshMontage stats={stats} story={[]} names={names} sample />);
    await userEvent.keyboard("{ArrowRight>6/}");
    expect(card().getAttribute("aria-label")).toBe("7 of 9: Top tools");
    await userEvent.click(screen.getByRole("button", { name: "Save image" }));
    expect(screen.getByRole("status").textContent).toBe("Stopped: zz-legacy still appears on this card. Nothing was saved.");
    expect(shot.domToCanvas).not.toHaveBeenCalled();
    expect(clicked).not.toHaveBeenCalled();
  });
});

describe("Montage: Projects", () => {
  it("has no Projects button on sample data", () => {
    render(<Montage stats={sampleStats} story={story} sample />);
    expect(screen.queryByRole("button", { name: "Projects" })).toBeNull();
  });

  it("opens the Projects screen, ignores card keys while open, and returns focus on Close", async () => {
    const catalog = [{ id: "/Users/x/Developer/app", folderName: "app", sessions: 3, commits: 1, lastActive: null, git: true, exists: true }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: { catalog, edits: { projects: {} } } }))));
    const { user } = setup();
    const button = screen.getByRole("button", { name: "Projects" });
    await user.click(button);
    expect(await screen.findByLabelText("Name for app")).toBeTruthy();
    key("ArrowRight");
    expect(document.querySelector('[aria-roledescription="card"]')!.getAttribute("aria-label")).toMatch(/^1 of/);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(button);
    vi.unstubAllGlobals();
  });
});

describe("CardFrame", () => {
  it("says Tap to start on the live intro and shows the label in export mode", () => {
    const [intro] = buildCards(sampleStats, []);
    const { container, rerender } = render(<CardFrame card={intro} number={1} total={11} label="2026" />);
    // The intro's kicker also says "Cahoots · 2026", so check the footer itself.
    const foot = () => container.querySelector(".card-foot")?.textContent;
    expect(foot()).toBe("Tap to start01/11");
    rerender(<CardFrame card={intro} number={1} total={11} label="2026" mode="export" />);
    expect(foot()).toBe("Cahoots · 202601/11");
  });
});

describe("Montage: settings link", () => {
  it("links real cards back to setup, and leaves it off the sample", () => {
    setup();
    expect(screen.getByRole("link", { name: "Change the range, model or private terms" }).getAttribute("href")).toBe("/setup");
    cleanup();
    render(<Montage stats={sampleStats} story={story} sample />);
    expect(screen.queryByRole("link", { name: /Change the range/ })).toBeNull();
  });

  it("puts the card and its controls before the rails, so Tab reaches them first", () => {
    setup();
    const next = screen.getByRole("button", { name: "Next" });
    const link = screen.getByRole("link", { name: "Change the range, model or private terms" });
    const index = screen.getByRole("navigation", { name: "Cards" });
    expect(next.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.compareDocumentPosition(index) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("Montage: read a story card as text", () => {
  const storyAt = ids.indexOf("story-hardest_bug");
  const toggle = () => screen.queryByRole("button", { name: /^(Read as text|Hide text)$/ });

  it("offers no text view on a numbers card", () => {
    setup();
    expect(toggle()).toBeNull();
  });

  it("shows the story's title, body and source at page size, and hides them again", async () => {
    const { user } = setup();
    goTo(storyAt);
    const button = toggle()!;
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: /as text$/ })).toBeNull();

    await user.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.textContent).toBe("Hide text");
    const region = screen.getByRole("region", { name: `${titles[storyAt]}, as text` });
    expect(button.getAttribute("aria-controls")).toBe(region.id);
    expect(region.querySelector("h2")?.textContent).toBe("The loop");
    expect(region.textContent).toContain("It kept looping.");
    expect(region.textContent).toContain("From 2 sessions in Copperline, Sep");
    // Outside the card, so Save image never captures it.
    expect(card().contains(region)).toBe(false);

    await user.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: /as text$/ })).toBeNull();
  });

  it("goes away on a card without a story, and space on the toggle does not change card", async () => {
    const { user } = setup();
    goTo(storyAt);
    await user.click(toggle()!);
    key(" ", {}, toggle()!);
    expect(position()).toBe(storyAt);
    key("ArrowRight");
    expect(position()).toBe(storyAt + 1);
    expect(toggle()).toBeNull();
    expect(screen.queryByRole("region", { name: /as text$/ })).toBeNull();
  });

  it("keeps the text view from widening the page: its width never counts toward the stage", () => {
    const css = readFileSync(path.join(process.cwd(), "src/components/montage/montage.css"), "utf8");
    expect(css).toMatch(/\.card-text\s*\{[^}]*contain:\s*inline-size/);
  });

  it("wraps the buttons under 360px instead of clipping Next", () => {
    const css = readFileSync(path.join(process.cwd(), "src/components/montage/montage.css"), "utf8");
    expect(css).toMatch(/@media \(max-width: 359px\)\s*\{\s*\.controls\s*\{[^}]*flex-wrap:\s*wrap/);
  });
});

describe("hidden project names in the text view", () => {
  beforeEach(() => vi.resetModules());

  it("shows the nickname, never the hidden name", async () => {
    const name = "Copperline";
    window.localStorage.setItem("cahoots.share.v1", JSON.stringify({ hidden: [name], nicknames: { [name]: "The client app" } }));
    const { Montage: FreshMontage } = await import("./Montage");
    render(<FreshMontage stats={sampleStats} story={story} sample={false} />);
    fireEvent.click(screen.getAllByRole("button", { name: new RegExp(`^${ids.indexOf("story-hardest_bug") + 1}`) })[0]);
    await userEvent.click(screen.getByRole("button", { name: "Read as text" }));
    const region = screen.getByRole("region", { name: /as text$/ });
    expect(region.textContent).toContain("The client app");
    expect(region.textContent).not.toContain(name);
  });
});
