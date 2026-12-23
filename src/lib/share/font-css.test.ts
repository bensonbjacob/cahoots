import { describe, expect, it } from "vitest";
import { embeddedFontCss, fontFaceRules } from "./font-css";

const ORIGIN = "http://127.0.0.1:55530";
const SHEET = `${ORIGIN}/_next/static/chunks/a.css`;
const face = (url: string) => ({ cssText: `@font-face { font-family: Fraunces; src: url(${url}) format("woff2"); }` });
const fakeDoc = (sheets: unknown[]) => ({ baseURI: `${ORIGIN}/montage`, styleSheets: sheets }) as unknown as Document;

describe("fontFaceRules", () => {
  it("resolves font files against their stylesheet, not the page, also inside @layer", () => {
    const css = fontFaceRules(
      fakeDoc([{ href: SHEET, cssRules: [face("../media/x.woff2"), { cssText: ".a { }" }, { cssText: "@layer base { }", cssRules: [face('"../media/y.woff2"')] }] }]),
    );
    expect(css).toHaveLength(2);
    expect(css[0]).toContain(`url("${ORIGIN}/_next/static/media/x.woff2")`);
    expect(css[1]).toContain(`url("${ORIGIN}/_next/static/media/y.woff2")`);
  });
  it("skips a stylesheet the page may not read", () => {
    const blocked = { href: "https://x.invalid/a.css", get cssRules() { throw new Error("SecurityError"); } };
    expect(fontFaceRules(fakeDoc([blocked]))).toEqual([]);
  });
});

describe("embeddedFontCss", () => {
  it("puts every font file inside the CSS, because modern-screenshot won't fetch it", async () => {
    const asked: string[] = [];
    const css = await embeddedFontCss(fakeDoc([{ href: SHEET, cssRules: [face("../media/x.woff2"), face("data:font/woff2;base64,AA==")] }]), async (u) => {
      asked.push(u);
      return "data:font/woff2;base64,BB==";
    });
    expect(asked).toEqual([`${ORIGIN}/_next/static/media/x.woff2`]);
    expect(css).toContain('url("data:font/woff2;base64,BB==")');
    expect(css).toContain('url("data:font/woff2;base64,AA==")');
    expect(css).not.toContain("http");
  });
  it("fails instead of leaving a font out", async () => {
    const doc = fakeDoc([{ href: SHEET, cssRules: [face("../media/x.woff2")] }]);
    await expect(embeddedFontCss(doc, async () => { throw new Error("missing"); })).rejects.toThrow("missing");
  });
});
