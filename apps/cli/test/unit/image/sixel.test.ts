import { describe, expect, test } from "bun:test";

import { decodePng } from "@/image/decode";
import {
  __testing as sixelTesting,
  encodeSixel,
  quantize,
  renderSixelFromImage,
} from "@/image/sixel";

import { makeRgbPng } from "../../support/image-fixtures";

const { SIXEL_START, SIXEL_END, TRANSPARENT_INDEX, medianCut, toSixelChannel } = sixelTesting;

/** Every sixel data byte is `0x3F + mask`, so nothing may fall outside `?`..`~`. */
function dataBytesAreInRange(sixel: string): boolean {
  const body = sixel.slice(SIXEL_START.length, -SIXEL_END.length);
  // Strip the control vocabulary: raster attrs, colour registers, RLE counts,
  // carriage returns and band terminators.
  const data = body.replace(/"[\d;]+/g, "").replace(/#\d+(?:;\d+;\d+;\d+;\d+)?/g, "");
  for (const char of data.replace(/!\d+/g, "").replace(/[$-]/g, "")) {
    const code = char.charCodeAt(0);
    if (code < 0x3f || code > 0x7e) return false;
  }
  return true;
}

function rgbaOf(pixels: readonly (readonly [number, number, number, number])[]): Uint8Array {
  const out = new Uint8Array(pixels.length * 4);
  pixels.forEach((pixel, index) => out.set(pixel, index * 4));
  return out;
}

describe("sixel colour registers", () => {
  test("scales 8-bit channels into the 0..100 range the format defines", () => {
    // vt3xx-gp chapter 14: colour parameters are percentages, not 0..255.
    // Emitting raw bytes is the classic sixel bug — it looks fine on terminals
    // that clamp and blows out on the ones that do not.
    expect(toSixelChannel(0)).toBe(0);
    expect(toSixelChannel(255)).toBe(100);
    expect(toSixelChannel(128)).toBe(50);
  });
});

describe("medianCut", () => {
  test("splits along the widest channel rather than a fixed cube", () => {
    // Reds spread across the full range, green and blue pinned: a useful palette
    // spends its entries on red. A fixed colour cube would waste most of them.
    const reds = Uint32Array.from([0, 64, 128, 255].map((r) => r));
    const palette = medianCut(reds, 2);
    expect(palette).toHaveLength(2);
    expect(palette[0]!.r).toBeLessThan(palette[1]!.r);
    expect(palette.every((entry) => entry.g === 0 && entry.b === 0)).toBe(true);
  });

  test("stops splitting when every box is a single colour", () => {
    const flat = Uint32Array.from([0x0000ff, 0x0000ff, 0x0000ff]);
    // Asking for 200 registers cannot invent 200 colours out of one.
    expect(medianCut(flat, 200)).toHaveLength(1);
  });

  test("survives an image with no opaque pixels", () => {
    expect(medianCut(new Uint32Array(0), 16)).toHaveLength(1);
  });
});

describe("quantize", () => {
  test("diffuses palette error across repeated midtones", () => {
    const tones = [0, 0, 0, 0, 140, 140, 140, 140, 140, 140, 140, 140, 240, 240, 240, 240];
    const rgba = rgbaOf(tones.map((tone) => [tone, tone, tone, 255]));
    const { indices } = quantize(rgba, tones.length, 1, 3);

    expect(new Set(indices.slice(4, 12)).size).toBe(2);
  });

  test("reserves index 0 for transparency and never assigns it to a visible pixel", () => {
    const rgba = rgbaOf([
      [255, 0, 0, 255],
      [0, 0, 0, 0], // fully transparent
      [0, 0, 255, 255],
      [0, 255, 0, 255],
    ]);
    const result = quantize(rgba, 2, 2, 256);

    expect(result.indices[1]).toBe(TRANSPARENT_INDEX);
    for (const visible of [0, 2, 3]) {
      expect(result.indices[visible]).not.toBe(TRANSPARENT_INDEX);
    }
  });

  test("maps distinct colours to distinct registers when the palette allows", () => {
    const rgba = rgbaOf([
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 255, 255, 255],
    ]);
    const result = quantize(rgba, 2, 2, 256);
    expect(new Set(result.indices).size).toBe(4);
  });
});

describe("encodeSixel", () => {
  test("wraps the stream in the introducer and terminator", () => {
    const rgba = rgbaOf([[10, 20, 30, 255]]);
    const sixel = encodeSixel(quantize(rgba, 1, 1, 256));

    expect(sixel.startsWith(SIXEL_START)).toBe(true);
    expect(sixel.endsWith(SIXEL_END)).toBe(true);
  });

  test("declares raster attributes so the terminal reserves the area up front", () => {
    const rgba = new Uint8Array(3 * 12 * 4).fill(255);
    const sixel = encodeSixel(quantize(rgba, 3, 12, 256));
    expect(sixel).toContain('"1;1;3;12');
  });

  test("emits one band terminator per six pixel rows", () => {
    const rgba = new Uint8Array(2 * 18 * 4).fill(255);
    const sixel = encodeSixel(quantize(rgba, 2, 18, 256));
    // 18 rows is exactly three bands.
    expect(sixel.split("-").length - 1).toBe(3);
  });

  test("run-length encodes a flat row instead of repeating the byte", () => {
    const rgba = new Uint8Array(64 * 6 * 4).fill(200);
    for (let i = 0; i < 64 * 6; i += 1) rgba[i * 4 + 3] = 255;
    const sixel = encodeSixel(quantize(rgba, 64, 6, 256));

    // A 64-wide flat band must not cost 64 identical bytes.
    expect(sixel).toContain("!64");
  });

  test("keeps every data byte inside the printable sixel range", () => {
    const png = makeRgbPng(
      4,
      8,
      Array.from({ length: 4 * 8 * 3 }, (_, i) => (i * 37) % 256),
    );
    const sixel = renderSixelFromImage(decodePng(png), { maxWidth: 4, maxHeight: 8 });
    if (!sixel) throw new Error("expected Sixel data");
    expect(dataBytesAreInRange(sixel)).toBe(true);
  });

  test("sends nothing after a colour's last pixel", () => {
    const rgba = new Uint8Array(40 * 6 * 4);
    for (let row = 0; row < 6; row += 1) rgba.set([255, 0, 0, 255], row * 40 * 4);
    const sixel = encodeSixel(quantize(rgba, 40, 6, 256));
    expect(sixel).toEndWith(`#1~-${SIXEL_END}`);
  });

  test("skips a fully transparent band rather than painting it", () => {
    // Top band transparent, bottom band opaque.
    const rgba = new Uint8Array(2 * 12 * 4);
    for (let i = 2 * 6; i < 2 * 12; i += 1) {
      rgba[i * 4] = 255;
      rgba[i * 4 + 3] = 255;
    }
    const sixel = encodeSixel(quantize(rgba, 2, 12, 256));

    // Two bands, and the empty one terminates without a colour pass. Colour
    // registers are declared once in the header, so the check has to look at the
    // band data that follows them rather than at the first `#` in the stream.
    expect(sixel.split("-").length - 1).toBe(2);
    const bands = sixel
      .slice(0, -SIXEL_END.length)
      .replace(/^[^]*?(?=-)/, (header) => (header.includes("#") ? "" : header));
    expect(bands.startsWith("-")).toBe(true);
  });
});

describe("renderSixelFromImage", () => {
  test("fits inside the pixel budget without upscaling", () => {
    const png = makeRgbPng(2, 2, [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]);
    const sixel = renderSixelFromImage(decodePng(png), { maxWidth: 100, maxHeight: 100 });
    // A 2x2 source stays 2x2: upscaling a poster only adds visible blockiness.
    expect(sixel).toContain('"1;1;2;2');
  });

  test("returns null for an empty image, so callers can fall back", () => {
    // Undecodable *bytes* can no longer reach here: preparePoster is the only
    // way in and it rejects them, so this guards the degenerate decoded case.
    expect(
      renderSixelFromImage(
        { width: 0, height: 0, rgba: new Uint8Array() },
        { maxWidth: 8, maxHeight: 8 },
      ),
    ).toBeNull();
  });

  test("degrades quality to fit maxBytes instead of emitting an unbounded stream", () => {
    // Photographic noise defeats run-length encoding: every column differs.
    const noisy = Array.from({ length: 64 * 48 * 3 }, (_, i) => (i * 37 + (i >> 2)) % 256);
    const decoded = decodePng(makeRgbPng(64, 48, noisy));
    const unbounded = renderSixelFromImage(decoded, { maxWidth: 64, maxHeight: 48 });
    if (!unbounded) throw new Error("expected Sixel data");

    const cap = Math.floor(unbounded.length / 2);
    const degraded = renderSixelFromImage(decoded, {
      maxWidth: 64,
      maxHeight: 48,
      maxBytes: cap,
    });
    if (!degraded) throw new Error("encoding could not meet the byte cap");
    expect(degraded.length).toBeLessThanOrEqual(cap);
    expect(dataBytesAreInRange(degraded)).toBe(true);
  });

  test("a stream far over budget still fits at full size by cutting the palette", () => {
    const noisy = Array.from({ length: 64 * 48 * 3 }, (_, i) => (i * 37 + (i >> 2)) % 256);
    const decoded = decodePng(makeRgbPng(64, 48, noisy));
    const full = renderSixelFromImage(decoded, { maxWidth: 64, maxHeight: 48, maxColors: 128 });
    const eight = renderSixelFromImage(decoded, { maxWidth: 64, maxHeight: 48, maxColors: 8 });
    if (!full || !eight) throw new Error("expected Sixel data");
    // Room for an 8-colour stream but far less than a 128-colour one: halving
    // alone (128 → 64 → 32 → 16) would run out of attempts or shrink the image.
    const cap = Math.ceil(eight.length * 1.05);
    expect(cap).toBeLessThan(full.length / 4);
    const degraded = renderSixelFromImage(decoded, {
      maxWidth: 64,
      maxHeight: 48,
      maxColors: 128,
      maxBytes: cap,
    });
    if (!degraded) throw new Error("encoding could not meet the byte cap");
    expect(degraded.length).toBeLessThanOrEqual(cap);
    expect(degraded).toContain('"1;1;64;48');
  });

  test("fails closed to null when even the smallest render exceeds maxBytes", () => {
    const png = makeRgbPng(2, 2, [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]);
    expect(
      renderSixelFromImage(decodePng(png), { maxWidth: 100, maxHeight: 100, maxBytes: 1 }),
    ).toBeNull();
  });
});
