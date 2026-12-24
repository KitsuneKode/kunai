/**
 * The small updates of a release: for every program, what changed since the
 * release before it. The updater rebuilds the new program from the one it has
 * (`native-installer/release-difference.ts`) and checks it against the signed
 * SHA256SUMS, exactly as it checks a full download.
 *
 *   bun scripts/packaging/release-differences.ts <version> <native directory> <output directory>
 *
 * Adds the files to the draft release for that version. The list goes up last,
 * so an updater never finds a file named that is not there yet.
 */

import { createHash, createPrivateKey, sign } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { constants, zstdCompressSync } from "node:zlib";

import { $ } from "bun";

import {
  DIFFERENCE_MANIFEST_NAME,
  releaseManifestStatement,
  verifyReleaseManifestSignature,
} from "../../apps/cli/src/services/update/checksum-signature";
import {
  DIFFERENCE_PIECE_BYTES,
  differenceDictionaryRange,
  releaseDifferenceName,
} from "../../apps/cli/src/services/update/native-installer/release-difference";
import { RELEASE_BINARY_TARGETS } from "../../apps/cli/src/services/update/platform-assets";
import pin from "../../apps/cli/src/services/update/release-key.json";
import { parseSumsFile } from "./render-channels";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function isReleaseDifferenceAsset(name: string): boolean {
  return (
    name === DIFFERENCE_MANIFEST_NAME ||
    name === `${DIFFERENCE_MANIFEST_NAME}.sig` ||
    RELEASE_BINARY_TARGETS.some(
      ({ out }) =>
        name.startsWith(`${out}.from-`) && /^\d+\.\d+\.\d+\.zst$/.test(name.slice(out.length + 6)),
    )
  );
}

/** Large tables, or zstd forgets most of the old program before it can use it. */
const TABLE_LOG = 25;

export function createReleaseDifference(from: Uint8Array, to: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let index = 0; index * DIFFERENCE_PIECE_BYTES < to.length; index += 1) {
    const { start, length } = differenceDictionaryRange(index, from.length);
    const at = index * DIFFERENCE_PIECE_BYTES;
    const frame = zstdCompressSync(to.subarray(at, at + DIFFERENCE_PIECE_BYTES), {
      ...(length > 0 && { dictionary: from.subarray(start, start + length) }),
      params: {
        [constants.ZSTD_c_compressionLevel]: 3,
        [constants.ZSTD_c_windowLog]: TABLE_LOG,
        [constants.ZSTD_c_hashLog]: TABLE_LOG,
        [constants.ZSTD_c_chainLog]: TABLE_LOG,
      },
    });
    const size = Buffer.alloc(4);
    size.writeUInt32LE(frame.length);
    parts.push(size, frame);
  }
  return Buffer.concat(parts);
}

/** Writes the list of difference files and its signature. */
export function signReleaseDifferences(input: {
  readonly version: string;
  readonly directory: string;
  readonly names: readonly string[];
  readonly privateKey: string;
  readonly publicKey: string;
}): void {
  const { version, directory, publicKey } = input;
  const manifest = Buffer.from(
    [...input.names]
      .sort()
      .map((name) => `${sha256(readFileSync(join(directory, name)))}  ${name}\n`)
      .join(""),
  );
  const statement = Buffer.from(
    releaseManifestStatement(version, DIFFERENCE_MANIFEST_NAME, manifest),
  );
  const signature = sign(null, statement, createPrivateKey(input.privateKey));
  verifyReleaseManifestSignature({
    version,
    name: DIFFERENCE_MANIFEST_NAME,
    manifest,
    signature,
    spki: publicKey,
  });
  writeFileSync(join(directory, DIFFERENCE_MANIFEST_NAME), manifest);
  writeFileSync(join(directory, `${DIFFERENCE_MANIFEST_NAME}.sig`), signature);
}

/** The release people have now. The one being made is still a draft, so it is not "latest". */
async function previousRelease(directory: string): Promise<string> {
  const tag = (await $`gh release view --json tagName --jq .tagName`.text()).trim();
  const patterns = RELEASE_BINARY_TARGETS.flatMap(({ out }) => ["--pattern", out]);
  await $`gh release download ${tag} --dir ${directory} --clobber ${patterns} --pattern SHA256SUMS --pattern SHA256SUMS.sig`;
  const version = tag.replace(/^v/, "");
  const manifest = readFileSync(join(directory, "SHA256SUMS"));
  verifyReleaseManifestSignature({
    version,
    name: "SHA256SUMS",
    manifest,
    signature: readFileSync(join(directory, "SHA256SUMS.sig")),
    spki: pin.ed25519Spki,
  });
  const sums = parseSumsFile(manifest.toString("utf8"));
  for (const { out } of RELEASE_BINARY_TARGETS) {
    if (sums.get(out) !== sha256(readFileSync(join(directory, out))))
      throw new Error(`${out} of ${tag} does not match its checksum`);
  }
  return version;
}

async function main(): Promise<void> {
  const [version, native, directory] = process.argv.slice(2);
  const privateKey = process.env.KUNAI_CHECKSUM_SIGNING_KEY;
  if (!version || !native || !directory)
    throw new Error("Expected <version> <native directory> <output directory>");
  if (!privateKey) throw new Error("Missing protected checksum signing key");
  const old = join(directory, "previous");
  mkdirSync(old, { recursive: true });
  const from = await previousRelease(old);
  if (from === version) throw new Error(`v${version} is already the latest release`);

  const names: string[] = [];
  for (const { out } of RELEASE_BINARY_TARGETS) {
    const difference = createReleaseDifference(
      readFileSync(join(old, out)),
      readFileSync(join(native, out)),
    );
    const name = releaseDifferenceName(out, from);
    writeFileSync(join(directory, name), difference);
    names.push(name);
    console.log(`${name} ${(difference.length / 1_000_000).toFixed(1)} MB`);
  }
  signReleaseDifferences({ version, directory, names, privateKey, publicKey: pin.ed25519Spki });
  const files = (list: readonly string[]) => list.map((name) => join(directory, name));
  await $`gh release upload v${version} ${files(names)}`;
  await $`gh release upload v${version} ${files([`${DIFFERENCE_MANIFEST_NAME}.sig`, DIFFERENCE_MANIFEST_NAME])}`;
}

if (import.meta.main) await main();
