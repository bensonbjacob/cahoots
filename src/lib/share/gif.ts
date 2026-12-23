import { applyPalette, GIFEncoder, quantize } from "gifenc";

export interface RgbaFrame {
  data: Uint8ClampedArray | Uint8Array;
  /** How long this frame stays up. A held card is one frame with a long delay. */
  delayMs: number;
}

const cancelled = () => new DOMException("Export cancelled", "AbortError");

/** Encodes frames into a GIF that loops forever. Each frame gets its own 256-color palette. */
export async function encodeGif(
  frames: Iterable<RgbaFrame> | AsyncIterable<RgbaFrame>,
  width: number,
  height: number,
  opts: { signal?: AbortSignal; onFrame?: () => void } = {},
): Promise<Uint8Array> {
  const gif = GIFEncoder();
  for await (const f of frames) {
    if (opts.signal?.aborted) throw cancelled();
    const palette = quantize(f.data, 256);
    gif.writeFrame(applyPalette(f.data, palette), width, height, { palette, delay: f.delayMs, repeat: 0 });
    opts.onFrame?.();
    // Let the page repaint the progress bar between frames.
    await new Promise((r) => setTimeout(r, 0));
  }
  if (opts.signal?.aborted) throw cancelled();
  gif.finish();
  return gif.bytes();
}
