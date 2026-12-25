import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  applyReleaseDifference,
  DIFFERENCE_PIECE_BYTES,
} from "@/services/update/native-installer/release-difference";
import { RELEASE_BINARY_TARGETS } from "@/services/update/platform-assets";

import {
  createReleaseDifference,
  isReleaseDifferenceAsset,
} from "../../../../../../../scripts/packaging/release-differences";

const [target] = RELEASE_BINARY_TARGETS;
if (!target) throw new Error("No release targets");

/** Bytes that do not compress, the same on every run. */
function noise(length: number): Buffer {
  const bytes = Buffer.alloc(length);
  let state = 0x9e3779b9;
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    bytes[index] = state >>> 24;
  }
  return bytes;
}

test("a program over several pieces, with bytes moved, comes back whole and small", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kunai-difference-"));
  try {
    const old = noise(DIFFERENCE_PIECE_BYTES * 2 + 4_321);
    const next = Buffer.concat([old.subarray(0, 5_000), Buffer.from("new"), old.subarray(5_000)]);
    const difference = createReleaseDifference(old, next);
    expect(difference.length).toBeLessThan(next.length / 50);

    const path = (name: string) => join(directory, name);
    await Promise.all([writeFile(path("old"), old), writeFile(path("difference"), difference)]);
    const built = await applyReleaseDifference({
      differencePath: path("difference"),
      oldBinaryPath: path("old"),
      outputPath: path("new"),
      target,
    });
    expect(built.sizeBytes).toBe(next.length);
    expect((await readFile(path("new"))).equals(next)).toBe(true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("only difference files count as extra release files", () => {
  for (const name of [
    "SHA256SUMS.differences",
    "SHA256SUMS.differences.sig",
    "kunai-linux-x64.from-0.5.0.zst",
    "kunai-windows-x64.exe.from-0.5.0.zst",
  ])
    expect(isReleaseDifferenceAsset(name), name).toBe(true);
  for (const name of [
    "SHA256SUMS",
    "kunai-linux-x64",
    "kunai-linux-x64.tar.zst",
    "kunai-linux-x64.from-latest.zst",
    "other.from-0.5.0.zst",
  ])
    expect(isReleaseDifferenceAsset(name), name).toBe(false);
});
