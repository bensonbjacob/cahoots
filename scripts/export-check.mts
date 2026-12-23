// scripts/export-check.mts
// Real-browser check of Share exports. Needs the dev server on :3000 and ffmpeg/ffprobe on PATH.
// Usage: pnpm check:export [base-url]
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, webkit, type Browser, type Page } from "playwright";
import { buildTimeline, totalMs } from "@/lib/share/timeline";

const base = process.argv[2] ?? "http://localhost:3000";
const dir = mkdtempSync(path.join(tmpdir(), "cahoots-export-"));
const results: string[] = [];
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
};

for (const tool of ["ffmpeg", "ffprobe"]) {
  try {
    execFileSync(tool, ["-version"], { stdio: "ignore" });
  } catch {
    console.error(`${tool} not found on PATH; install it (brew install ffmpeg) to run this check.`);
    process.exit(2);
  }
}

async function download(page: Page, click: () => Promise<void>, name: string): Promise<string> {
  const [d] = await Promise.all([page.waitForEvent("download", { timeout: 180_000 }), click()]);
  const file = path.join(dir, name);
  await d.saveAs(file);
  return file;
}

const rgb = (file: string, w: number, h: number, seek?: number) =>
  execFileSync("ffmpeg", [
    "-v", "error",
    ...(seek === undefined ? [] : ["-ss", String(seek)]),
    "-i", file, "-frames:v", "1", "-vf", `scale=${w}:${h}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
  ], { maxBuffer: w * h * 3 + 1024 }); // one raw frame; the 1 MB default is too small

const mad = (a: Buffer, b: Buffer) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
};

// Fonts: the saved image must look like the card on screen. The same card with its fonts blocked is the
// control: if it scored as well as the real one, this check could not see a wrong font.
async function fontCheck(name: string, file: string, browser: Browser, png: string, sample: string) {
  const shot = async (blockFonts: boolean) => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
    if (blockFonts) await p.route(/\.woff2?(\?|$)/, (r) => r.abort());
    await p.goto(`${base}/montage?sample=${sample}`);
    await p.locator(".card").first().waitFor({ state: "visible" });
    await p.evaluate(() => document.fonts.ready);
    const out = path.join(dir, `${file}-screen${blockFonts ? "-nofonts" : ""}.png`);
    await p.locator(".card").first().screenshot({ path: out });
    await p.close();
    return out;
  };
  // Rows 10% to 90%: the footer differs on purpose ("Tap to start").
  const body = (f: string) => rgb(f, 270, 480).subarray(270 * 48 * 3, 270 * 432 * 3);
  const saved = body(png);
  const real = mad(body(await shot(false)), saved);
  const control = mad(body(await shot(true)), saved);
  check(`${name} saved image has the fonts on screen`, real < 6 && real * 2 < control, `mean diff ${real.toFixed(1)}, with fonts blocked ${control.toFixed(1)}`);
}

async function run(browserName: string, browser: Browser, sample: string) {
  const name = `${browserName} sample=${sample}`;
  const file = `${browserName}-${sample}`;
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", acceptDownloads: true });
  await page.goto(`${base}/montage?sample=${sample}`);
  await page.locator(".card").first().waitFor({ state: "visible" });
  await page.evaluate(() => document.fonts.ready);
  const png = await download(page, () => page.getByRole("button", { name: "Save image" }).click(), `${file}-intro.png`);

  await fontCheck(name, file, browser, png, sample);

  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share your cards" });
  await dialog.waitFor();
  const isStory = await dialog.locator(".export-stage .card").evaluateAll((els) => els.map((e) => e.querySelector(".c-story") !== null));
  const expectedS = totalMs(buildTimeline(isStory)) / 1000;

  const mp4Button = dialog.getByRole("button", { name: "Save MP4" });
  await page.waitForTimeout(500); // canMp4() resolves
  if (await mp4Button.isDisabled()) {
    results.push(`skip ${name} MP4 (no H.264 encoder in this build)`);
  } else {
    const mp4 = await download(page, () => mp4Button.click(), `${file}.mp4`);
    const info = JSON.parse(
      execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height:format=duration", "-of", "json", mp4]).toString(),
    );
    const s = info.streams[0];
    check(`${name} MP4 h264 1080x1920`, s.codec_name === "h264" && s.width === 1080 && s.height === 1920, `${s.codec_name} ${s.width}x${s.height}`);
    const dur = Number(info.format.duration);
    check(`${name} MP4 duration`, Math.abs(dur - expectedS) <= 0.5, `${dur.toFixed(2)}s vs ${expectedS.toFixed(2)}s`);
    const diff = mad(rgb(mp4, 1080, 1920, 1.0), rgb(png, 1080, 1920));
    check(`${name} MP4 frame matches the card`, diff < 12, `mean diff ${diff.toFixed(1)}`);
  }

  const gif = await download(page, () => dialog.getByRole("button", { name: "Save GIF" }).click(), `${file}.gif`);
  const g = readFileSync(gif);
  check(`${name} GIF header and 540x960`, g.subarray(0, 6).toString() === "GIF89a" && g.readUInt16LE(6) === 540 && g.readUInt16LE(8) === 960);
  const size = statSync(gif).size;
  check(`${name} GIF under 10 MB`, size <= 10 * 1024 * 1024, `${(size / 1024 / 1024).toFixed(2)} MB`);
  const gdiff = mad(rgb(gif, 540, 960), rgb(png, 540, 960));
  check(`${name} GIF first frame matches the card`, gdiff < 24, `mean diff ${gdiff.toFixed(1)}`);
  await page.close();
}

// The short sample and the long one (more cards, so a bigger GIF that may need the fallback timings).
const checkBrowser = async (name: string, launch: () => Promise<Browser>) => {
  const browser = await launch();
  try {
    for (const sample of ["1", "long"]) {
      try {
        await run(name, browser, sample);
      } catch (err) {
        check(`${name} sample=${sample} run`, false, err instanceof Error ? err.message : String(err));
      }
    }
  } finally {
    await browser.close();
  }
};
await Promise.all([checkBrowser("chromium", () => chromium.launch()), checkBrowser("webkit", () => webkit.launch())]);

// scripts/square-video.sh on a saved MP4: 1080x1080, h264, 30 fps, as long as its input.
function squareCheck(name: string, mp4: string) {
  const sq = path.join(dir, "square.mp4");
  const r = spawnSync("sh", ["scripts/square-video.sh", mp4, sq], { encoding: "utf8", timeout: 600_000 });
  check(`${name} square-video.sh exits 0`, r.status === 0, `status ${r.status}${r.status === 0 ? "" : ` ${r.stderr.trim().slice(-300)}`}`);
  if (r.status !== 0) return;
  const probe = (f: string) =>
    JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,r_frame_rate:format=duration", "-of", "json", f]).toString());
  const q = probe(sq);
  const s = q.streams[0];
  check(`${name} square MP4 h264 1080x1080 30 fps`, s.codec_name === "h264" && s.width === 1080 && s.height === 1080 && s.r_frame_rate === "30/1", `${s.codec_name} ${s.width}x${s.height} ${s.r_frame_rate}`);
  const inDur = Number(probe(mp4).format.duration);
  const outDur = Number(q.format.duration);
  check(`${name} square MP4 keeps the duration`, Math.abs(outDur - inDur) <= 0.1, `${outDur.toFixed(2)}s vs ${inDur.toFixed(2)}s`);
}

// make-media's retry and MISSING paths, with still #2 of a three-card batch dropped (CAHOOTS_MEDIA_DROP):
// dropped once, the second attempt saves it; dropped on all three attempts, it is named and the run fails.
function dropRun(times: number) {
  const name = `make-media drop #2 x${times}`;
  const out = mkdtempSync(path.join(tmpdir(), "cahoots-media-drop-"));
  const args = ["tsx", "scripts/make-media.mts", "--out", out, "--base", base, "--sample", "1", "--cards", "1,2,3", "--only", "images"];
  const r = spawnSync("pnpm", args, { encoding: "utf8", timeout: 600_000, env: { ...process.env, CAHOOTS_MEDIA_DROP: `2:${times}` } });
  const nums = readdirSync(out).filter((f) => /^cahoots-\d+-.*\.png$/.test(f)).map((f) => Number(/^cahoots-(\d+)-/.exec(f)![1])).sort();
  check(`${name} reports the miss`, /got 2 of 3 \(attempt 1\); missing #2 "/.test(r.stderr), r.stderr.trim().slice(-200));
  if (times < 3) {
    check(`${name} retries and exits 0`, r.status === 0, `status ${r.status}`);
    check(`${name} saves images 01-03`, nums.join() === "1,2,3", nums.join());
  } else {
    check(`${name} names the missing card and exits 1`, r.status === 1 && /MISSING card #2 "/.test(r.stderr), `status ${r.status}`);
    check(`${name} saves 01 and 03 only`, nums.join() === "1,3", nums.join());
  }
}

// scripts/make-media.mts as a child process: the stills, MP4, GIF and cards.txt it saves for posting.
// The whole sample has 11 cards, more than the eight per batch, so it takes the batched-stills path;
// the --cards 1,2,3,4,5 run is the single-batch path with the MP4 and GIF too.
function mediaRun(sample: string, expected: number, full: boolean, cards = "") {
  const name = `make-media sample=${sample}${cards ? ` cards=${cards}` : ""}`;
  const out = mkdtempSync(path.join(tmpdir(), `cahoots-media-${sample}-`));
  const args = ["tsx", "scripts/make-media.mts", "--out", out, "--base", base, "--sample", sample, ...(cards ? ["--cards", cards] : []), ...(full ? [] : ["--only", "images"])];
  const r = spawnSync("pnpm", args, { encoding: "utf8", timeout: 900_000 });
  check(`${name} exits 0`, r.status === 0, `status ${r.status}${r.status === 0 ? "" : ` ${r.stderr.trim().slice(-300)}`}`);
  const files = readdirSync(out);
  const stills = files.filter((f) => /^cahoots-\d+-.*\.png$/.test(f)).sort();
  const nums = stills.map((f) => Number(/^cahoots-(\d+)-/.exec(f)![1]));
  check(`${name} saves images 01-${String(expected).padStart(2, "0")}`, nums.length === expected && nums.every((n, i) => n === i + 1) && stills.every((f) => statSync(path.join(out, f)).size > 0), `${stills.length} found`);
  const txt = existsSync(path.join(out, "cards.txt")) ? readFileSync(path.join(out, "cards.txt"), "utf8") : "";
  const blocks = txt.split("\n").filter((l) => /^--- card \d+ ---$/.test(l)).length;
  check(`${name} cards.txt has one block per card`, blocks === expected, `${blocks} blocks`);
  if (full) {
    const mp4 = files.find((f) => f.endsWith(".mp4"));
    const gif = files.find((f) => f.endsWith(".gif"));
    check(`${name} saves a non-empty MP4`, !!mp4 && statSync(path.join(out, mp4)).size > 0);
    check(`${name} saves a non-empty GIF`, !!gif && statSync(path.join(out, gif)).size > 0);
    if (mp4) {
      try {
        execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name", "-of", "json", path.join(out, mp4)], { stdio: "pipe" });
        check(`${name} MP4 opens in ffprobe`, true);
        squareCheck(name, path.join(out, mp4));
      } catch {
        check(`${name} MP4 opens in ffprobe`, false);
      }
    }
  }
}
mediaRun("1", 5, true, "1,2,3,4,5");
mediaRun("1", 11, false);
dropRun(1);
dropRun(3);

for (const r of results) console.log(r);
console.log(`${failures} failures. Files in ${dir}`);
process.exit(failures ? 1 : 0);
