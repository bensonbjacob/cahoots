import { describe, expect, it } from "vitest";
import { encodeGif } from "./gif";

const solid = (w: number, h: number, rgb: [number, number, number]) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) d.set([...rgb, 255], i);
  return d;
};

describe("encodeGif", () => {
  it("writes a looping GIF89a of the given size with one image per frame", async () => {
    const bytes = await encodeGif(
      [
        { data: solid(8, 4, [240, 235, 223]), delayMs: 2500 },
        { data: solid(8, 4, [45, 79, 184]), delayMs: 83 },
      ],
      8,
      4,
    );
    expect(new TextDecoder().decode(bytes.slice(0, 6))).toBe("GIF89a");
    expect(bytes[6] | (bytes[7] << 8)).toBe(8);
    expect(bytes[8] | (bytes[9] << 8)).toBe(4);
    expect(bytes.filter((b) => b === 0x2c).length).toBeGreaterThanOrEqual(2); // image descriptors
    expect(new TextDecoder().decode(bytes)).toContain("NETSCAPE2.0"); // loop extension
    expect(bytes.at(-1)).toBe(0x3b);
  });

  it("stops with an AbortError when cancelled", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(encodeGif([{ data: solid(2, 2, [0, 0, 0]), delayMs: 10 }], 2, 2, { signal: ac.signal })).rejects.toThrow(/cancel/i);
  });
});
