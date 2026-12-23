// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleStats } from "@/app/montage/sample-stats";
import { namedProjects } from "@/lib/share/names";
import { DEFAULT_SETTINGS } from "@/lib/share/settings";
import { ShareScreen } from "./ShareScreen";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const exporter = {
  canMp4: async () => true,
  capture: async () => document.createElement("canvas"),
  gif: async () => ({ bytes: new Uint8Array([1]), overTarget: false }),
  mp4: async () => new Uint8Array([1]),
  download: () => {},
};

const allowAll = (async (_url: unknown, init?: { body?: string }) =>
  Response.json({ data: { blocked: (JSON.parse(init?.body ?? "{}").nicknames ?? []).map(() => false) } })) as unknown as typeof fetch;

function mount(onSettings = vi.fn(), settings = DEFAULT_SETTINGS) {
  render(
    <>
      <button type="button">behind</button>
      <ShareScreen stats={sampleStats} story={[]} label="2026" settings={settings} onSettings={onSettings} onClose={() => {}} exporter={exporter} fetcher={allowAll} />
      <button type="button">after</button>
    </>,
  );
  return onSettings;
}

describe("ShareScreen focus and status", () => {
  it("wraps Tab from the last control to the first and Shift+Tab back", async () => {
    mount();
    const dialog = screen.getByRole("dialog");
    const buttons = [...dialog.querySelectorAll<HTMLElement>("button, input")].filter((el) => !el.matches(":disabled"));
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    last.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(first);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(last);
  });

  it("keeps the status region rendered, and the stylesheet never display:none's it", () => {
    mount();
    expect(screen.getByRole("status")).toBeTruthy();
    const css = readFileSync("src/components/share/share.css", "utf8");
    expect(css).not.toMatch(/\.share-status:empty\s*\{[^}]*display:\s*none/);
  });

  it("holds nickname typing locally and commits once after a pause", () => {
    vi.useFakeTimers();
    const name = namedProjects(sampleStats, [])[0];
    const onSettings = mount(vi.fn(), { excluded: [], hidden: [name], nicknames: {} });
    const box = screen.getByRole("textbox", { name: `Nickname for ${name}` }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "Ac" } });
    fireEvent.change(box, { target: { value: "Acme" } });
    expect(box.value).toBe("Acme");
    expect(onSettings).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onSettings).toHaveBeenCalledTimes(1);
    expect(onSettings.mock.calls[0][0].nicknames).toEqual({ [name]: "Acme" });
  });

  it("commits a pending nickname on blur", () => {
    const name = namedProjects(sampleStats, [])[0];
    const onSettings = mount(vi.fn(), { excluded: [], hidden: [name], nicknames: {} });
    const box = screen.getByRole("textbox", { name: `Nickname for ${name}` });
    fireEvent.change(box, { target: { value: "Zed" } });
    fireEvent.blur(box);
    expect(onSettings).toHaveBeenCalledTimes(1);
  });
});

describe("ShareScreen findings 4, 5 and 6", () => {
  const [a, b] = sampleStats.projects;
  const clash = { excluded: [], hidden: [a.project, b.project], nicknames: { [a.project]: "Same", [b.project]: "same" } };

  it("ties a nickname problem to its field and says why Save is disabled", async () => {
    mount(vi.fn(), clash);
    await waitFor(() => expect(screen.getByRole("textbox", { name: `Nickname for ${a.project}` }).getAttribute("aria-invalid")).toBeNull());
    const box = screen.getByRole("textbox", { name: `Nickname for ${b.project}` });
    expect(box.getAttribute("aria-invalid")).toBe("true");
    const msg = document.getElementById(box.getAttribute("aria-describedby")!)!;
    expect(msg.textContent).toMatch(/Same nickname as/);
    expect(msg.getAttribute("role")).toBe("alert");
    const ok = screen.getByRole("textbox", { name: `Nickname for ${a.project}` });
    expect(ok.getAttribute("aria-invalid")).toBeNull();
    const save = screen.getByRole("button", { name: "Save GIF" });
    const why = document.getElementById(save.getAttribute("aria-describedby")!)!;
    expect(why.textContent).toMatch(/nickname/i);
  });

  it("keeps focus on Next at the last card, ignores the click, and announces the card", async () => {
    mount();
    const next = screen.getByRole("button", { name: "Next" });
    const back = screen.getByRole("button", { name: "Back" });
    expect(back.getAttribute("aria-disabled")).toBe("true");
    expect(back).toHaveProperty("disabled", false);
    const live = screen.getByTestId("share-preview-live");
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.textContent).toMatch(/^Card 1 of (\d+): /);
    const total = Number(live.textContent!.match(/of (\d+)/)![1]);
    next.focus();
    for (let i = 1; i < total + 2; i++) await userEvent.click(next);
    expect(document.activeElement).toBe(next);
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(live.textContent).toMatch(new RegExp(`^Card ${total} of ${total}: `));
    await userEvent.click(back);
    expect(live.textContent).toMatch(new RegExp(`^Card ${total - 1} of ${total}: `));
  });

  it("keeps the Save button focused and aria-busy while exporting, then still focused", async () => {
    let release!: () => void;
    const slow = { ...exporter, capture: () => new Promise<HTMLCanvasElement>((r) => (release = () => r(document.createElement("canvas")))) };
    render(
      <ShareScreen stats={sampleStats} story={[]} label="2026" settings={DEFAULT_SETTINGS} onSettings={() => {}} onClose={() => {}} exporter={slow} />,
    );
    const save = screen.getByRole("button", { name: "Save images" });
    save.focus();
    await userEvent.click(save);
    expect(document.activeElement).toBe(save);
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(save.getAttribute("aria-busy")).toBe("true");
    expect(save).toHaveProperty("disabled", false);
    await userEvent.click(save);
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    release?.();
    await screen.findByText(/Cancelled/);
    expect(document.activeElement).toBe(save);
    expect(save.getAttribute("aria-disabled")).toBeNull();
  });
});
