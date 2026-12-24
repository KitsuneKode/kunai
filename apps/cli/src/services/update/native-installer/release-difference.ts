import { createHash } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { constants, zstdDecompress } from "node:zlib";

import type { ReleaseBinaryTarget } from "../platform-assets";
import type { ExtractedReleaseBinary } from "./release-archive";

/**
 * A difference file holds only what changed since the release before it.
 *
 * It is the new program cut into pieces. Each piece is a zstd frame that uses
 * the same stretch of the old program, and one piece to either side, as its
 * dictionary. Pieces keep memory small: a whole program as one dictionary takes
 * over 400 MB to apply. Every frame has its length in front, as four bytes.
 *
 * Installed updaters read this format, so a change needs a new file name.
 */
export const DIFFERENCE_PIECE_BYTES = 8 * 1024 * 1024;

export function releaseDifferenceName(assetName: string, fromVersion: string): string {
  return `${assetName}.from-${fromVersion}.zst`;
}

/** The stretch of the old program that piece `index` may copy from. */
export function differenceDictionaryRange(
  index: number,
  oldBytes: number,
): { readonly start: number; readonly length: number } {
  const start = Math.min(oldBytes, Math.max(0, index - 1) * DIFFERENCE_PIECE_BYTES);
  const end = Math.min(oldBytes, (index + 2) * DIFFERENCE_PIECE_BYTES);
  return { start, length: end - start };
}

const decompress = promisify(zstdDecompress);

export async function applyReleaseDifference(input: {
  readonly differencePath: string;
  readonly oldBinaryPath: string;
  readonly outputPath: string;
  readonly target: ReleaseBinaryTarget;
}): Promise<ExtractedReleaseBinary> {
  const difference = await readFile(input.differencePath);
  const hash = createHash("sha256");
  let sizeBytes = 0;
  await using old = await open(input.oldBinaryPath, "r");
  await using output = await open(input.outputPath, "w");
  const oldBytes = (await old.stat()).size;
  const stretch = Buffer.alloc(Math.min(oldBytes, 3 * DIFFERENCE_PIECE_BYTES));
  for (let index = 0, at = 0; at < difference.length; index += 1) {
    const end = at + 4 + difference.readUInt32LE(at);
    if (end > difference.length) throw new Error("The difference file is cut short");
    const { start, length } = differenceDictionaryRange(index, oldBytes);
    const dictionary = stretch.subarray(0, length);
    await old.read(dictionary, 0, length, start);
    const piece = await decompress(difference.subarray(at + 4, end), {
      ...(length > 0 && { dictionary }),
      maxOutputLength: DIFFERENCE_PIECE_BYTES,
      params: { [constants.ZSTD_d_windowLogMax]: 25 },
    });
    sizeBytes += piece.length;
    if (sizeBytes > input.target.maxBinaryBytes) throw new Error("The new program is too large");
    hash.update(piece);
    await output.writeFile(piece);
    at = end;
  }
  return { sha256: hash.digest("hex"), sizeBytes };
}
