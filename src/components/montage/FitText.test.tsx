// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FitText } from "./FitText";

const WIDTH_PROPS = ["scrollWidth", "clientWidth"] as const;
const original = Object.fromEntries(
  WIDTH_PROPS.map((p) => [p, Object.getOwnPropertyDescriptor(HTMLElement.prototype, p)]),
) as Record<(typeof WIDTH_PROPS)[number], PropertyDescriptor | undefined>;

/** jsdom has no layout: fake a box `box` px wide; text is `perChar` px per character at --fit 1. */
function fakeByLength(perChar: number, box: number) {
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get(this: HTMLElement) {
      const natural = (this.textContent ?? "").length * perChar;
      return Math.round(natural * Number(this.style.getPropertyValue("--fit") || 1));
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => box });
}

/** Text that is `natural` px wide at --fit 1, whatever it says. */
function fake(natural: number, box: number) {
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return Math.round(natural * Number(this.style.getPropertyValue("--fit") || 1));
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => box });
}

const fitOf = (el: HTMLElement) => Number(el.style.getPropertyValue("--fit"));

afterEach(() => {
  cleanup();
  for (const p of WIDTH_PROPS) {
    const d = original[p];
    if (d) Object.defineProperty(HTMLElement.prototype, p, d);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[p];
  }
});

describe("FitText", () => {
  it("leaves text that fits at full size", () => {
    fake(300, 400);
    const { container } = render(<FitText>Sep 30</FitText>);
    const el = container.querySelector(".fit") as HTMLElement;
    expect(fitOf(el)).toBe(1);
    expect(el.dataset.wrap).toBeUndefined();
  });

  it("shrinks text that is too wide until it fits", () => {
    fake(1000, 600);
    const { container } = render(<FitText>Copperline</FitText>);
    const el = container.querySelector(".fit") as HTMLElement;
    expect(fitOf(el)).toBeLessThanOrEqual(0.6);
    expect(fitOf(el)).toBeGreaterThan(0.55);
  });

  it("stops at the floor and lets the text wrap", () => {
    fake(1000, 100);
    const { container } = render(<FitText min={0.5}>mcp__claude-in-chrome__browser_batch</FitText>);
    const el = container.querySelector(".fit") as HTMLElement;
    expect(fitOf(el)).toBe(0.5);
    expect(el.dataset.wrap).toBe("true");
  });

  it("re-fits when the text changes: a long name shrinks, a short one grows back", () => {
    fakeByLength(20, 200);
    const { container, rerender } = render(<FitText>a-very-long-project-name</FitText>);
    const el = container.querySelector(".fit") as HTMLElement;
    expect(fitOf(el)).toBeLessThan(1);
    rerender(<FitText>short</FitText>);
    expect(fitOf(el)).toBe(1);
    expect(el.dataset.wrap).toBeUndefined();
  });

  it("does not re-fit when a parent re-renders with the same text", () => {
    fake(300, 400);
    const { container, rerender } = render(<FitText>{["Sep", " ", 30]}</FitText>);
    const el = container.querySelector(".fit") as HTMLElement;
    el.style.setProperty("--fit", "0.7");
    rerender(<FitText>{["Sep", " ", 30]}</FitText>);
    expect(fitOf(el)).toBe(0.7);
  });

  it.each([0, -1, Number.NaN])("never shrinks to nothing when min is %s", (min) => {
    fake(1000, 10);
    const { container } = render(<FitText min={min}>Copperline</FitText>);
    const el = container.querySelector(".fit") as HTMLElement;
    expect(fitOf(el)).toBeGreaterThan(0);
    expect(el.dataset.wrap).toBe("true");
  });

  it("never grows past full size when min is above 1", () => {
    fake(1000, 600);
    const { container } = render(<FitText min={2}>Copperline</FitText>);
    const el = container.querySelector(".fit") as HTMLElement;
    expect(fitOf(el)).toBe(1);
    expect(el.dataset.wrap).toBe("true");
  });

  it("does not re-fit after unmount when fonts finish loading", async () => {
    fake(300, 400);
    let ready!: () => void;
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { ready: new Promise<void>((r) => (ready = r)) },
    });
    try {
      const { container, unmount } = render(<FitText>Sep 30</FitText>);
      const el = container.querySelector(".fit") as HTMLElement;
      const set = vi.spyOn(el.style, "setProperty");
      unmount();
      ready();
      await Promise.resolve();
      await Promise.resolve();
      expect(set).not.toHaveBeenCalled();
    } finally {
      delete (document as unknown as Record<string, unknown>).fonts;
    }
  });
});
