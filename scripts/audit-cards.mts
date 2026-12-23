// Walk every montage card in Chromium and WebKit at several window sizes (and WebKit page zoom)
// and report any text that leaves its card, runs into the footer or under a drawing, or any sideways scroll.
// Usage: pnpm tsx scripts/audit-cards.mts [baseUrl]   (needs `pnpm dev` running)
import { chromium, webkit, type Browser, type Page } from "playwright";

const base = process.argv[2] ?? "http://localhost:3000";
const SIZES: [number, number][] = [[1280, 800], [1440, 900], [1450, 1320], [1920, 1080], [390, 844], [768, 1024]];
const ZOOMS = ["1", "1.15", "1.25"];
const PATHS = ["/montage?sample=1", "/montage?sample=long", "/montage"];

const CHECK = `(() => {
  const card = document.querySelector('.card'); if (!card) return ['no card'];
  const cr = card.getBoundingClientRect(); const foot = card.querySelector('.card-foot').getBoundingClientRect();
  const out = [];
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push('page scrolls sideways');
  // A drawing is where its shapes are painted, not its whole svg box (which is mostly blank).
  const arts = [...card.querySelectorAll('.art')].map((a) => {
    const shapes = [...a.querySelectorAll('path, rect, circle, ellipse, line, polyline, polygon')].map((s) => s.getBoundingClientRect());
    if (!shapes.length) return a.getBoundingClientRect();
    return { left: Math.min(...shapes.map((s) => s.left)), top: Math.min(...shapes.map((s) => s.top)), right: Math.max(...shapes.map((s) => s.right)), bottom: Math.max(...shapes.map((s) => s.bottom)) };
  });
  const hits = (b, a) => b.right > b.left && b.bottom > b.top && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
  for (const el of card.querySelectorAll('*')) {
    if (el.children.length || !el.textContent.trim()) continue;
    const r = document.createRange(); r.selectNodeContents(el); const t = r.getBoundingClientRect();
    // Text clipped by its own box (e.g. an ellipsis) only shows inside that box.
    const b = { left: t.left, top: t.top, right: t.right, bottom: t.bottom };
    for (let p = el; p && p !== card; p = p.parentElement) {
      const cs = getComputedStyle(p); const pr = p.getBoundingClientRect();
      if (cs.overflowX !== 'visible') { b.left = Math.max(b.left, pr.left); b.right = Math.min(b.right, pr.right); }
      if (cs.overflowY !== 'visible') { b.top = Math.max(b.top, pr.top); b.bottom = Math.min(b.bottom, pr.bottom); }
    }
    const what = (el.className || el.tagName) + ' "' + el.textContent.trim().slice(0, 24) + '"';
    if (b.right > cr.right - 2 || b.left < cr.left + 2 || b.bottom > cr.bottom) out.push('outside card: ' + what);
    else if (!el.closest('.card-foot') && b.bottom > foot.top + 1) out.push('runs into footer: ' + what);
    // The outro stamp sits in the empty corner of the box drawing's bounding rectangle, on purpose.
    else if (!el.closest('.art, .stamp') && arts.some((a) => hits(b, a))) out.push('runs under the drawing: ' + what);
  }
  return out;
})()`;

// Press ArrowRight until card n shows. A press before hydration is dropped, which would audit one
// card twice and skip the last, so wait for the label to change and press again if it doesn't.
async function next(page: Page, n: number) {
  const shown = `document.querySelector('.card')?.getAttribute('aria-label')?.startsWith('${n} of ')`;
  for (let tries = 0; tries < 5; tries++) {
    await page.keyboard.press("ArrowRight");
    try {
      return void (await page.waitForFunction(shown, undefined, { timeout: 1000 }));
    } catch {}
  }
  throw new Error(`card ${n} never showed`);
}

async function audit(name: string, browser: Browser, zooms: string[], path: string): Promise<string[]> {
  const findings: string[] = [];
    for (const [w, h] of SIZES)
      for (const zoom of zooms) {
        const page = await browser.newPage({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
        await page.goto(base + path);
        // Next streams the page into a hidden boundary first; a card measured there is 0x0.
        await page.locator(".card").waitFor({ state: "visible" });
        await page.evaluate(() => document.fonts.ready);
        if (zoom !== "1") await page.evaluate((z) => (document.documentElement.style.zoom = z), zoom);
        const count = await page.locator(".progress span").count();
        if (count === 0) findings.push(`${name} ${path} ${w}x${h} zoom ${zoom} | no cards found`);
        for (let i = 0; i < count; i++) {
          await page.waitForTimeout(150);
          const label = (await page.locator(".card").getAttribute("aria-label")) ?? `card ${i + 1}`;
          for (const f of (await page.evaluate(CHECK)) as string[]) findings.push(`${name} ${path} ${w}x${h} zoom ${zoom} | ${label} | ${f}`);
          if (i < count - 1) await next(page, i + 2);
        }
        await page.close();
      }
  return findings;
}

const runs: [string, () => Promise<Browser>, string[]][] = [
  ["chromium", () => chromium.launch(), ["1"]],
  ["webkit", () => webkit.launch(), ZOOMS],
];
// Six walks at once (two browsers, three decks each); most of the time is waiting for cards to settle.
const all = (
  await Promise.all(
    runs.map(async ([name, launch, zooms]) => {
      // Closed even when a page times out, so a failed run never leaves browser processes behind.
      const browser = await launch();
      try {
        const walks = await Promise.allSettled(PATHS.map((path) => audit(name, browser, zooms, path)));
        return walks.map((w) => {
          if (w.status === "rejected") throw w.reason;
          return w.value;
        });
      } finally {
        await browser.close();
      }
    }),
  )
).flat(2);
for (const f of all) console.log(f);
console.log(`${all.length} findings`);
process.exit(all.length ? 1 : 0);
