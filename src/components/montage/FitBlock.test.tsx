// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FitBlock } from "./FitBlock";

/** jsdom has no layout: fake a box `box` px tall holding content that is `natural` px tall at --story-fit 1. */
function fake(natural: number, box: number) {
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return Math.round(natural * Number(this.style.getPropertyValue("--story-fit") || 1));
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => box });
}

const fitOf = (el: HTMLElement) => Number(el.style.getPropertyValue("--story-fit"));

function block(min?: number) {
  const { container } = render(
    <FitBlock className="c c-story" min={min}>
      <h3>Title</h3>
      <p>Body</p>
    </FitBlock>,
  );
  return container.firstElementChild as HTMLElement;
}

afterEach(cleanup);

describe("FitBlock", () => {
  it("renders its children in a div with the given class", () => {
    fake(300, 400);
    const el = block();
    expect(el.tagName).toBe("DIV");
    expect(el.className).toBe("c c-story");
    expect(el.querySelector("h3")?.textContent).toBe("Title");
  });

  it("leaves content that fits at full size", () => {
    fake(300, 400);
    expect(fitOf(block())).toBe(1);
  });

  it("shrinks content that is too tall until it fits", () => {
    fake(1000, 800);
    const fit = fitOf(block());
    expect(fit).toBeLessThanOrEqual(0.8);
    expect(fit).toBeGreaterThan(0.75);
  });

  it("stops at the floor (0.7 by default)", () => {
    fake(1000, 100);
    expect(fitOf(block())).toBe(0.7);
  });

  it("honours a custom floor", () => {
    fake(1000, 100);
    expect(fitOf(block(0.5))).toBe(0.5);
  });
});
