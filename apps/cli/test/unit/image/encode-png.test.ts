import { expect, test } from "bun:test";

import { decodePng } from "@/image/decode";
import { encodePng } from "@/image/encode-png";

test("the pixels come back exactly, clear ones included", () => {
  const [width, height] = [7, 5];
  const rgba = Uint8Array.from({ length: width * height * 4 }, (_, at) =>
    at % 4 === 3 ? (at % 3 === 0 ? 0 : 255) : (at * 37) % 256,
  );
  const decoded = decodePng(encodePng({ width, height, rgba }));
  expect([decoded.width, decoded.height]).toEqual([width, height]);
  for (let at = 0; at < rgba.length; at += 4) {
    expect(decoded.rgba[at + 3]).toBe(rgba[at + 3] ?? -1);
    if (rgba[at + 3] === 0) continue;
    expect(decoded.rgba.subarray(at, at + 3)).toEqual(rgba.subarray(at, at + 3));
  }
});

test("other software reads it", async () => {
  const rgba = new Uint8Array(4 * 4 * 4).fill(200);
  const jpeg = await new Bun.Image(encodePng({ width: 4, height: 4, rgba })).jpeg().bytes();
  expect([jpeg[0], jpeg[1]]).toEqual([0xff, 0xd8]);
});
