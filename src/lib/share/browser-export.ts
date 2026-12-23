import { embeddedFontCss } from "./font-css";
import type { RgbaFrame } from "./gif";
import { buildTimeline, DEFAULT_DURATIONS, SHORT_DURATIONS, slideSteps, totalMs, type Durations, type Segment } from "./timeline";

export const EXPORT_WIDTH = 1080;
export const EXPORT_HEIGHT = 1920;
export const GIF_MAX_BYTES = 10 * 1024 * 1024;
const GIF_W = 540;
const GIF_H = 960;
const MP4_FPS = 30;

/**
 * The card's layout size and the scale that makes it 1080 x 1920. Not getBoundingClientRect: under
 * page zoom that is the zoomed size. Not offsetWidth alone: it rounds (365.625 to 366), which made
 * the PNG 1918 tall. The tiny nudge stops modern-screenshot's Math.floor losing a pixel.
 */
export function exportSize(node: HTMLElement) {
  const width = parseFloat(getComputedStyle(node).width) || node.offsetWidth;
  const height = (width * 16) / 9;
  return { scale: (EXPORT_WIDTH / width) * (1 + 1e-9), width, height };
}

/**
 * A card's text for the leak check. textContent alone runs element text together ("Top tools" +
 * "Lighthouse" reads "Top toolsLighthouse"), which hides whole words, so each text node is also
 * given on its own line.
 */
export function cardText(node: HTMLElement): string[] {
  const parts: string[] = [];
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) parts.push(n.textContent ?? "");
  return [node.textContent ?? "", parts.join("\n")];
}

export const canvasToPng = (c: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("The image came out empty."))), "image/png"));

export async function captureCard(node: HTMLElement): Promise<HTMLCanvasElement> {
  const { domToCanvas } = await import("modern-screenshot");
  node.dataset.exporting = "true";
  try {
    await document.fonts.ready;
    return await domToCanvas(node, { ...exportSize(node), font: { cssText: await embeddedFontCss() } });
  } finally {
    delete node.dataset.exporting;
  }
}

const ease = (p: number) => 1 - (1 - p) ** 3;

/** Draws one moment of the timeline: a held card, or two cards mid-slide. */
export function drawSegment(ctx: CanvasRenderingContext2D, cards: CanvasImageSource[], seg: Segment, p: number, w: number, h: number) {
  if (seg.kind === "hold") {
    ctx.drawImage(cards[seg.card], 0, 0, w, h);
    return;
  }
  const x = ease(p) * w;
  ctx.drawImage(cards[seg.from], -x, 0, w, h);
  ctx.drawImage(cards[seg.to], w - x, 0, w, h);
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, ctx: c.getContext("2d", { willReadFrequently: true })! };
}

async function* gifFrames(cards: HTMLCanvasElement[], segments: Segment[], fps: number): AsyncGenerator<RgbaFrame> {
  const { ctx } = canvas(GIF_W, GIF_H);
  for (const seg of segments) {
    if (seg.kind === "hold") {
      drawSegment(ctx, cards, seg, 1, GIF_W, GIF_H);
      yield { data: ctx.getImageData(0, 0, GIF_W, GIF_H).data, delayMs: seg.ms };
      continue;
    }
    for (const p of slideSteps(seg.ms, fps)) {
      drawSegment(ctx, cards, seg, p, GIF_W, GIF_H);
      yield { data: ctx.getImageData(0, 0, GIF_W, GIF_H).data, delayMs: 1000 / fps };
    }
  }
}

const frameCount = (segments: Segment[], fps: number) =>
  segments.reduce((n, s) => n + (s.kind === "hold" ? 1 : slideSteps(s.ms, fps).length), 0);

/** Tries normal timing at 12 fps, then short holds, then 10 fps, until the GIF is under the size target. */
export async function exportGif(
  cards: HTMLCanvasElement[],
  isStory: boolean[],
  opts: { signal?: AbortSignal; onProgress?: (p: number) => void } = {},
): Promise<{ bytes: Uint8Array; overTarget: boolean }> {
  const attempts: [Durations, number][] = [
    [DEFAULT_DURATIONS, 12],
    [SHORT_DURATIONS, 12],
    [SHORT_DURATIONS, 10],
  ];
  let bytes: Uint8Array = new Uint8Array();
  for (const [i, [durations, fps]] of attempts.entries()) {
    const segments = buildTimeline(isStory, durations);
    const total = frameCount(segments, fps);
    let done = 0;
    // Loaded on first GIF export so the encoder stays out of the Share screen chunk.
    const { encodeGif } = await import("./gif");
    bytes = await encodeGif(gifFrames(cards, segments, fps), GIF_W, GIF_H, {
      signal: opts.signal,
      onFrame: () => opts.onProgress?.((i + ++done / total) / attempts.length),
    });
    if (bytes.byteLength <= GIF_MAX_BYTES) {
      opts.onProgress?.(1);
      return { bytes, overTarget: false };
    }
  }
  opts.onProgress?.(1);
  return { bytes, overTarget: true };
}

export async function canEncodeMp4(): Promise<boolean> {
  if (typeof VideoEncoder === "undefined") return false;
  const { getFirstEncodableVideoCodec } = await import("mediabunny");
  return (await getFirstEncodableVideoCodec(["avc"], { width: EXPORT_WIDTH, height: EXPORT_HEIGHT })) === "avc";
}

/** 1080 x 1920, 30 fps, H.264, silent. Every frame is a real frame, so the rate is constant. */
export async function exportMp4(
  cards: HTMLCanvasElement[],
  isStory: boolean[],
  opts: { signal?: AbortSignal; onProgress?: (p: number) => void } = {},
): Promise<Uint8Array> {
  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality } = await import("mediabunny");
  const { c, ctx } = canvas(EXPORT_WIDTH, EXPORT_HEIGHT);
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const source = new CanvasSource(c, { codec: "avc", quality: new Quality("high") });
  output.addVideoTrack(source);
  await output.start();

  try {
    const segments = buildTimeline(isStory);
    const total = Math.round((totalMs(segments) * MP4_FPS) / 1000);
    let frame = 0;
    for (const seg of segments) {
      const n = Math.max(1, Math.round((seg.ms * MP4_FPS) / 1000));
      for (let k = 1; k <= n; k++) {
        if (opts.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
        drawSegment(ctx, cards, seg, k / n, EXPORT_WIDTH, EXPORT_HEIGHT);
        await source.add(frame / MP4_FPS, 1 / MP4_FPS);
        frame++;
        opts.onProgress?.(Math.min(1, frame / total));
      }
    }
    await output.finalize();
  } catch (err) {
    // Frees the encoder when the export is cancelled or fails part way.
    if (output.state !== "finalized" && output.state !== "canceled") await output.cancel().catch(() => {});
    throw err;
  }
  return new Uint8Array(output.target.buffer!);
}

export function downloadBytes(bytes: Uint8Array | Blob, filename: string, type: string) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type Exporter = {
  canMp4(): Promise<boolean>;
  capture(node: HTMLElement): Promise<HTMLCanvasElement>;
  gif: typeof exportGif;
  mp4: typeof exportMp4;
  download: typeof downloadBytes;
};

export const browserExporter: Exporter = { canMp4: canEncodeMp4, capture: captureCard, gif: exportGif, mp4: exportMp4, download: downloadBytes };
