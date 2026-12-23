/* oxlint-disable typescript/no-non-null-assertion -- every index is computed from the size of the buffer it reads */
// The four paintings the opening moves between. The files are embedded in the
// binary; each is the site's own picture at the size a terminal can show.

import { preparePoster } from "@/image/native-image";
import { PAINTINGS } from "@kunai/design/opening";

import bridge from "../brand/opening/bridge.webp" with { type: "file" };
import bus from "../brand/opening/bus.webp" with { type: "file" };
import kanna from "../brand/opening/kanna.webp" with { type: "file" };
import moth from "../brand/opening/moth.webp" with { type: "file" };
import type { Raster } from "./light";

/** Each painting, and where the light in it comes from. */
export const PICTURES = {
  kanna: { file: kanna, light: PAINTINGS.kanna },
  moth: { file: moth, light: PAINTINGS.moth },
  bus: { file: bus, light: PAINTINGS.bus },
  bridge: { file: bridge, light: PAINTINGS.bridge },
} as const satisfies Record<
  string,
  { readonly file: string; readonly light: { readonly x: number; readonly y: number } }
>;

export type PictureName = keyof typeof PICTURES;

export async function loadPicture(name: PictureName): Promise<Raster | null> {
  const bytes = await Bun.file(PICTURES[name].file).bytes();
  const ready = await preparePoster(bytes, { maxWidthPx: 1120, maxHeightPx: 630 });
  if (!ready) return null;
  const { width, height, rgba } = ready.image;
  const rgb = new Uint8Array(width * height * 3);
  for (let from = 0, to = 0; to < rgb.length; from += 4, to += 3) {
    rgb[to] = rgba[from]!;
    rgb[to + 1] = rgba[from + 1]!;
    rgb[to + 2] = rgba[from + 2]!;
  }
  return { width, height, rgb };
}
