import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { isJsonNumber, isJsonObject, isJsonString } from "@kunai/types";

/** What an attempt folder is a part of, and which process was writing it. */
const PARTIAL_KEY_FILE = "partial.json";
const MEDIA_FILE = "media.mp4";
/** Only folders the job store named this way are ever removed or moved. */
const ATTEMPT_FOLDER = /\.claim-\d+$/;
/** Parameters that change on every visit and say nothing about the file. */
const VOLATILE_PARAMETER =
  /^(?:e|exp|expires?|expiry|expiration|hash|hmac|md5|policy|key-pair-id|s|sig|signature|st|t|token|verify|x-amz-.*)$/i;

export interface PartialSource {
  readonly providerId: string;
  readonly streamUrl: string;
  readonly quality?: string | null;
}

interface PartialRecord {
  readonly key: string;
  readonly writer: number;
}

/**
 * Names the file being fetched without storing its address, which can carry a
 * login token. Two attempts may share bytes only when these are equal.
 */
export function partialKey(source: PartialSource): string {
  let address = source.streamUrl;
  try {
    const url = new URL(source.streamUrl);
    const kept = [...url.searchParams]
      .filter(([name]) => !VOLATILE_PARAMETER.test(name))
      .map(([name, value]) => `${name}=${value}`)
      .toSorted();
    address = `${url.origin}${url.pathname}?${kept.join("&")}`;
  } catch {
    // Not a URL we can take apart. The whole text is still a valid name.
  }
  return createHash("sha256")
    .update(JSON.stringify([source.providerId, source.quality ?? null, address]))
    .digest("hex");
}

function isAttemptFolder(path: string | undefined): path is string {
  return path !== undefined && ATTEMPT_FOLDER.test(path);
}

/** True unless the system says no process has this number. */
function mayStillRun(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return !(cause instanceof Error && "code" in cause && cause.code === "ESRCH");
  }
}

async function readPartialRecord(folder: string): Promise<PartialRecord | null> {
  try {
    const value = JSON.parse(await readFile(join(folder, PARTIAL_KEY_FILE), "utf8"));
    if (!isJsonObject(value) || !isJsonString(value.key) || !isJsonNumber(value.writer)) {
      return null;
    }
    return { key: value.key, writer: value.writer };
  } catch {
    return null;
  }
}

/** Removes everything but the partial media and its key. */
async function keepOnlyPartials(folder: string): Promise<void> {
  for (const name of await readdir(folder)) {
    const partial = name.startsWith("media.") && name !== MEDIA_FILE && !name.includes(".temp.");
    if (partial || name === PARTIAL_KEY_FILE) continue;
    await rm(join(folder, name), { recursive: true, force: true });
  }
}

/**
 * Creates this attempt's folder, starting from what the previous attempt left.
 *
 * The previous folder is taken only when the process that wrote it is gone: a
 * download that outlived a crash would otherwise write into the same file.
 */
export async function openAttemptFolder(
  folder: string,
  previous: string | undefined,
): Promise<void> {
  await mkdir(dirname(folder), { recursive: true });
  if (isAttemptFolder(previous) && previous !== folder) {
    const record = await readPartialRecord(previous);
    if (record && !mayStillRun(record.writer)) {
      try {
        await rename(previous, folder);
        await keepOnlyPartials(folder);
        return;
      } catch {
        // Fall through to an empty folder: starting over is always correct.
        await rm(folder, { recursive: true, force: true });
      }
    }
    await rm(previous, { recursive: true, force: true }).catch(() => undefined);
  }
  await mkdir(folder);
}

/** Drops leftovers that belong to a different stream. True when some remain. */
export async function matchPartial(folder: string, source: PartialSource): Promise<boolean> {
  const record = await readPartialRecord(folder);
  if (record?.key === partialKey(source)) return true;
  if (record === null) return false;
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder);
  return false;
}

/** Lets a later attempt continue this one. Losing the note only costs a restart. */
export async function notePartial(
  folder: string,
  source: PartialSource,
  writer: number | undefined,
): Promise<void> {
  if (writer === undefined) return;
  const record: PartialRecord = { key: partialKey(source), writer };
  await writeFile(join(folder, PARTIAL_KEY_FILE), JSON.stringify(record)).catch(() => undefined);
}

export async function removeAttemptFolder(folder: string | undefined): Promise<void> {
  if (isAttemptFolder(folder)) await rm(folder, { recursive: true, force: true });
}
