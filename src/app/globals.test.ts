import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Every rule's selector with the at-rule blocks it sits in, outermost first. */
function rules(text: string): { selector: string; within: string[] }[] {
  const out: { selector: string; within: string[] }[] = [];
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") {
      const head = text.slice(start, i).trim();
      stack.push(head);
      if (!head.startsWith("@")) out.push({ selector: head, within: stack.slice(0, -1) });
      start = i + 1;
    } else if (ch === "}") {
      stack.pop();
      start = i + 1;
    } else if (ch === ";") {
      start = i + 1;
    }
  }
  return out;
}

describe("globals.css focus ring", () => {
  // An unlayered copy beat every focus-visible:outline-* utility (Tailwind's are in @layer utilities).
  it("keeps the global :focus-visible rule in @layer base", () => {
    const global = rules(css).filter((r) => r.selector.split(",").some((s) => s.trim() === ":focus-visible"));
    expect(global.length).toBeGreaterThan(0);
    for (const r of global) expect(r.within).toEqual(["@layer base"]);
  });

  it("finds rules inside and outside layers", () => {
    expect(rules("a{x:1}@layer base{b{y:2}}")).toEqual([
      { selector: "a", within: [] },
      { selector: "b", within: ["@layer base"] },
    ]);
  });
});
