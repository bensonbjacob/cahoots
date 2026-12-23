// scripts/make-media.mts
// Saves the Share screen's own exports (images, MP4, GIF) from the running app, for posting.
// Needs the dev server (pnpm dev). Every file goes through the Share screen's leak check; the text
// of each exported card is also written to cards.txt so it can be read before anything is posted.
//
//   pnpm tsx scripts/make-media.mts --out ~/Pictures/cahoots [--base http://127.0.0.1:3000]
//       [--sample 1] [--hide "Name One,Name Two"] [--skip "Card title,Other title"] [--cards 1,3,10] [--only text]
//
// --hide ticks "Hide" for those projects (they get codenames). --skip unticks cards by title;
// --cards keeps only the cards at those positions.
// --only text writes cards.txt and saves nothing else; --only images saves just the stills.
// Each batch of stills is checked against what was asked for; a missing card is retried, then named
// on stderr with a non-zero exit.
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { checkBase, checkOut } from "../src/lib/media-args";
import { chromium, type Download, type Page } from "playwright";

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    base: { type: "string", default: "http://127.0.0.1:3000" },
    sample: { type: "string" },
    hide: { type: "string", default: "" },
    skip: { type: "string", default: "" },
    cards: { type: "string", default: "" },
    only: { type: "string" },
  },
});
if (!values.out) {
  console.error("Usage: pnpm tsx scripts/make-media.mts --out <folder> [--hide a,b] [--skip a,b] [--only text]");
  process.exit(2);
}
const out = values.out.startsWith("~/") ? path.join(os.homedir(), values.out.slice(2)) : path.resolve(values.out);
const argError = checkBase(values.base as string) ?? checkOut(out, process.cwd());
if (argError) {
  console.error(argError);
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
// Test only (scripts/export-check.mts): CAHOOTS_MEDIA_DROP="n:times" cancels still #n of a batch on the
// first `times` saves, so the retry and MISSING paths can run. Its shorter idle wait keeps those runs quick.
const [dropN = 0, dropTimes = 1] = (process.env.CAHOOTS_MEDIA_DROP ?? "").split(":").filter(Boolean).map(Number);
let dropsLeft = dropN > 0 ? dropTimes : 0;

// Waits for `count` downloads, giving up after `idleMs` with no new one. Strict (the default) throws on a
// shortfall; partial returns what arrived so the caller can name what is missing.
async function save(page: Page, button: string, count = 1, opts: { partial?: boolean; idleMs?: number } = {}): Promise<string[]> {
  const idleMs = opts.idleMs ?? 300_000;
  const files: string[] = [];
  let finish: () => void = () => {};
  let fail: (e: Error) => void = () => {};
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (opts.partial) finish();
      else fail(new Error(`${button}: got ${files.length} of ${count} downloads, none for ${idleMs / 1000}s`));
    }, idleMs);
  };
  const done = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const pending: Promise<void>[] = [];
  const onDownload = (d: Download) => {
    if (button === "Save images" && dropsLeft > 0 && Number(/^cahoots-(\d+)-/.exec(d.suggestedFilename())?.[1]) === dropN) {
      dropsLeft--;
      pending.push(d.cancel().catch(() => {}));
      return;
    }
    pending.push(
      (async () => {
        const file = path.join(out, d.suggestedFilename());
        await d.saveAs(file);
        files.push(file);
        arm();
        if (files.length >= count) finish();
      })().catch((e) => fail(e instanceof Error ? e : new Error(String(e)))),
    );
  };
  // Attached before the click, so no download event can be missed.
  page.on("download", onDownload);
  arm();
  try {
    const dialog = page.getByRole("dialog", { name: "Share your cards" });
    await dialog.getByRole("button", { name: button }).click();
    // The Share screen says why when it refuses (its leak check) or fails; don't wait out the timer.
    const refused = (async () => {
      for (;;) {
        const text = (await dialog.locator(".share-status").textContent().catch(() => ""))?.trim() ?? "";
        if (/^(Stopped|Couldn|Cancelled)/.test(text)) throw new Error(`${button}: ${text}`);
        if (files.length >= count) return;
        await page.waitForTimeout(500);
      }
    })();
    await Promise.race([done, refused]);
    await done;
    await Promise.all(pending);
  } finally {
    clearTimeout(timer);
    page.off("download", onDownload);
  }
  return files.sort();
}

const browser = await chromium.launch();
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", acceptDownloads: true });
  await page.goto(`${values.base}/montage${values.sample ? `?sample=${values.sample}` : ""}`);
  await page.locator(".card").first().waitFor({ state: "visible" });
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share your cards" });
  await dialog.waitFor();

  for (const name of list(values.hide)) await dialog.getByRole("checkbox", { name: `Hide ${name}`, exact: true }).check();
  const cardBoxes = dialog.locator(".share-list").first();
  for (const title of list(values.skip)) await cardBoxes.getByLabel(title, { exact: true }).uncheck();
  // --cards 1,3,10 keeps only those cards, counted from 1 in the order the montage shows them.
  const keep = list(values.cards).map(Number);
  if (keep.length > 0) {
    const all = cardBoxes.getByRole("checkbox");
    for (let i = 0; i < (await all.count()); i++) await all.nth(i).setChecked(keep.includes(i + 1));
  }

  // What will be exported, exactly as it is drawn.
  const texts = await dialog.locator(".export-stage .card").evaluateAll((els) =>
    els.map((el) => {
      const parts: string[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent?.trim()) parts.push(n.textContent.trim());
      return parts.join("\n");
    }),
  );
  writeFileSync(path.join(out, "cards.txt"), texts.map((t, i) => `--- card ${i + 1} ---\n${t}`).join("\n\n") + "\n");
  console.log(`cards.txt: ${texts.length} cards`);

  if (values.only !== "text") {
    const status = dialog.locator(".share-status");
    // Browsers stop a burst of more than ten downloads, so images are saved eight cards at a time.
    const boxes = cardBoxes.getByRole("checkbox");
    const wanted: number[] = [];
    for (let i = 0; i < (await boxes.count()); i++) if (await boxes.nth(i).isChecked()) wanted.push(i);
    const titleOf = async (i: number) =>
      ((await boxes.nth(i).evaluate((el) => el.closest("label")?.textContent?.trim())) || `card ${i + 1}`).slice(0, 80);
    const final: string[] = [];
    for (let at = 0; at < wanted.length; at += 8) {
      const batch = wanted.slice(at, at + 8);
      for (const i of wanted) await boxes.nth(i).setChecked(batch.includes(i));
      // cahoots-03-tools.png numbers cards within the batch; each batch must land with 1..batch.length.
      let got = new Map<number, string>();
      for (let attempt = 1; attempt <= 3 && got.size < batch.length; attempt++) {
        got = new Map();
        for (const file of await save(page, "Save images", batch.length, { partial: true, idleMs: dropN > 0 ? 10_000 : 90_000 })) {
          const [, n] = /^cahoots-(\d+)-/.exec(path.basename(file)) ?? [];
          if (n) got.set(Number(n), file);
        }
        if (got.size < batch.length) {
          const missing = [];
          for (let k = 1; k <= batch.length; k++) if (!got.has(k)) missing.push(`#${at + k} "${await titleOf(batch[k - 1])}"`);
          console.error(`images: batch at card ${at + 1} got ${got.size} of ${batch.length} (attempt ${attempt}); missing ${missing.join(", ")}`);
        }
      }
      for (let k = 1; k <= batch.length; k++) {
        const file = got.get(k);
        if (!file) {
          failed = true;
          console.error(`images: MISSING card #${at + k} "${await titleOf(batch[k - 1])}" was never saved`);
          continue;
        }
        const rest = path.basename(file).replace(/^cahoots-\d+-/, "");
        const to = path.join(out, `cahoots-${String(at + k).padStart(2, "0")}-${rest}`);
        if (to !== file) {
          if (final.includes(to)) throw new Error(`images: ${path.basename(to)} was already saved by this run; refusing to overwrite it`);
          renameSync(file, to);
        }
        final.push(to);
      }
    }
    const saved = final.filter((f) => existsSync(f)).length;
    if (saved !== wanted.length) {
      failed = true;
      console.error(`images: asked for ${wanted.length}, ${saved} are on disk`);
    }
    for (const i of wanted) await boxes.nth(i).check();
    console.log(`images: ${saved} (${(await status.textContent())?.trim()})`);
    if (values.only !== "images") {
      await page.waitForTimeout(500);
      if (await dialog.getByRole("button", { name: "Save MP4" }).isDisabled()) {
        console.log("mp4: skipped (this browser build has no H.264 encoder)");
        failed = true;
      } else {
        console.log(`mp4: ${(await save(page, "Save MP4"))[0]}`);
      }
      console.log(`gif: ${(await save(page, "Save GIF"))[0]}`);
    }
  }
} catch (err) {
  failed = true;
  console.error(err instanceof Error ? err.message : err);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
