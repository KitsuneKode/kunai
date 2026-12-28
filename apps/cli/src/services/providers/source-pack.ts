import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { writeAtomicJson, writeAtomicText } from "@/infra/fs/atomic-write";
import { getKunaiPaths } from "@/services/storage/storage-read-models";
import { createDeadlineSignal, type CoreProviderModule } from "@kunai/core";
import {
  MAX_SOURCE_PACK_BYTES,
  MAX_SOURCE_PACK_MANIFEST_BYTES,
  runSourcePack,
  SOURCE_PACK_API,
  SOURCE_PACK_MANIFEST_NAME,
  type SignedSourcePackManifest,
  type SourcePackManifest,
} from "@kunai/providers/pack";
import { isJsonNumber, isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

import { embeddedReleaseKey } from "../update/checksum-signature";
import { readPublishedFile, type ManifestFetch } from "./manifest-fetch";
import { withManifestLock } from "./provider-hotfix-manifest";
import { publishedUrl } from "./provider-manifest-pin";
import { openSignedSourcePack } from "./source-pack-signature";

declare global {
  interface ImportMeta {
    /** Commit time of a release build, in seconds. Source runs have none. */
    readonly kunaiSourcesRevision?: number;
  }
}

/**
 * Downloaded source packs on disk (`.docs/providers.md` › Source packs).
 *
 * The bundled sources are always there. A pack only takes over when the release
 * key signed it, it is newer than what this build shipped with, and it ran once
 * without failing. Anything else leaves the bundled sources in charge.
 */
export type SourcePackStore = {
  /** Scripts. Safe to purge: the next check downloads the pack again. */
  readonly dir: string;
  /** Outlives a cache purge, so an old pack can never come back as new. */
  readonly statePath: string;
  readonly publicKey: string;
  /** Null in a source checkout: it always runs its own working copy. */
  readonly bundledRevision: number | null;
  readonly urlFor: (file: string) => string;
  readonly fetchImpl: ManifestFetch;
  readonly now: () => number;
};

export type SourcePackState = {
  readonly active: SignedSourcePackManifest | null;
  readonly previous: SignedSourcePackManifest | null;
  readonly highestRevision: number;
  /** Set by rollback and reset. Background checks leave the user's choice alone. */
  readonly hold: boolean;
  /**
   * Hash of a pack being tried for the first time, or one that failed. Written
   * before it runs, so a pack that takes the whole app down is not tried again.
   */
  readonly refused: string | null;
  readonly checkedAtMs: number;
};

export type SourcePackUpdate =
  | {
      readonly status: "updated";
      readonly manifest: SourcePackManifest;
      readonly modules: readonly CoreProviderModule[];
    }
  | { readonly status: "current" | "skipped" }
  | { readonly status: "failed"; readonly reason: string };

const FETCH_TIMEOUT_MS = 20_000;

const EMPTY_STATE: SourcePackState = {
  active: null,
  previous: null,
  highestRevision: 0,
  hold: false,
  refused: null,
  checkedAtMs: 0,
};

export function sourcePackStore(overrides: Partial<SourcePackStore> = {}): SourcePackStore {
  const paths = getKunaiPaths();
  return {
    dir: join(paths.cacheDir, "source-pack"),
    statePath: join(paths.configDir, "source-pack.json"),
    publicKey: embeddedReleaseKey,
    bundledRevision: import.meta.kunaiSourcesRevision ?? null,
    urlFor: publishedUrl,
    fetchImpl: fetch,
    now: Date.now,
    ...overrides,
  };
}

/** Whether this build can use packs at all. */
export function supportsSourcePacks(store: SourcePackStore): boolean {
  return store.publicKey !== "" && store.bundledRevision !== null;
}

export function readSourcePackState(store: SourcePackStore): SourcePackState {
  let raw: JsonValue;
  try {
    // SAFETY: JSON.parse returns JSON values; every field below is checked.
    raw = JSON.parse(readFileSync(store.statePath, "utf8")) as JsonValue;
  } catch {
    return EMPTY_STATE;
  }
  if (!isJsonObject(raw)) return EMPTY_STATE;
  const signed = (value: JsonValue | undefined) => {
    const opened = store.publicKey && value ? openSignedSourcePack(value, store.publicKey) : null;
    return opened?.ok ? opened.signed : null;
  };
  return {
    active: signed(raw.active),
    previous: signed(raw.previous),
    highestRevision: isJsonNumber(raw.highestRevision) ? raw.highestRevision : 0,
    hold: raw.hold === true,
    refused: isJsonString(raw.refused) ? raw.refused : null,
    checkedAtMs: isJsonNumber(raw.checkedAtMs) ? raw.checkedAtMs : 0,
  };
}

function scriptPath(store: SourcePackStore, manifest: SourcePackManifest): string {
  return join(store.dir, `${manifest.revision}.js`);
}

function isNewerThanBundled(store: SourcePackStore, manifest: SourcePackManifest): boolean {
  return (
    manifest.api === SOURCE_PACK_API &&
    store.bundledRevision !== null &&
    manifest.revision > store.bundledRevision
  );
}

function readScript(store: SourcePackStore, manifest: SourcePackManifest): string | null {
  try {
    const code = readFileSync(scriptPath(store, manifest), "utf8");
    return createHash("sha256").update(code).digest("hex") === manifest.sha256 ? code : null;
  } catch {
    return null;
  }
}

/** The pack in use, if its script is still on disk and unchanged. */
export function activeSourcePack(store: SourcePackStore): SourcePackManifest | null {
  if (!supportsSourcePacks(store)) return null;
  const manifest = readSourcePackState(store).active?.manifest;
  return manifest && isNewerThanBundled(store, manifest) && existsSync(scriptPath(store, manifest))
    ? manifest
    : null;
}

/** Null means "use the bundled sources". Never throws. */
export async function loadActiveSourcePack(store: SourcePackStore): Promise<{
  readonly manifest: SourcePackManifest;
  readonly modules: readonly CoreProviderModule[];
} | null> {
  const manifest = activeSourcePack(store);
  if (!manifest) return null;
  const code = readScript(store, manifest);
  if (code === null) return null;
  try {
    return { manifest, modules: await runSourcePack(code, manifest.sources) };
  } catch {
    await change(store, () => ({ active: null, refused: manifest.sha256 })).catch(() => undefined);
    return null;
  }
}

async function change(
  store: SourcePackStore,
  next: (state: SourcePackState) => Partial<SourcePackState>,
): Promise<SourcePackState> {
  return withManifestLock(store.statePath, async () => {
    const state = readSourcePackState(store);
    const merged = { ...state, ...next(state) };
    await writeAtomicJson(store.statePath, merged);
    return merged;
  });
}

async function download(
  store: SourcePackStore,
  file: string,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const deadline = createDeadlineSignal(undefined, FETCH_TIMEOUT_MS);
  try {
    const found = await readPublishedFile(
      store.fetchImpl,
      store.urlFor(file),
      deadline.signal,
      maxBytes,
    );
    if (!found.ok) throw new Error(`HTTP ${found.status}`);
    return found.bytes;
  } finally {
    deadline.release();
  }
}

export async function updateSourcePack(
  store: SourcePackStore,
  options: {
    /** A person asked: check now, and lift a rollback or reset. */
    readonly asked?: boolean;
    readonly minIntervalMs?: number;
  } = {},
): Promise<SourcePackUpdate> {
  if (!supportsSourcePacks(store)) return { status: "skipped" };
  const before = readSourcePackState(store);
  const sinceCheck = store.now() - before.checkedAtMs;
  if (
    !options.asked &&
    (before.hold || (sinceCheck >= 0 && sinceCheck < (options.minIntervalMs ?? 0)))
  ) {
    return { status: "skipped" };
  }

  try {
    const text = new TextDecoder().decode(
      await download(store, SOURCE_PACK_MANIFEST_NAME, MAX_SOURCE_PACK_MANIFEST_BYTES),
    );
    // SAFETY: JSON.parse returns JSON values; openSignedSourcePack checks the shape.
    const opened = openSignedSourcePack(JSON.parse(text) as JsonValue, store.publicKey);
    if (!opened.ok) return { status: "failed", reason: opened.reason };
    const { manifest } = opened.signed;
    await change(store, (state) => ({
      checkedAtMs: store.now(),
      hold: options.asked ? false : state.hold,
    }));

    if (manifest.api !== SOURCE_PACK_API) {
      return options.asked
        ? { status: "failed", reason: "The newest sources need a newer Kunai. Run kunai upgrade" }
        : { status: "current" };
    }
    if (!isNewerThanBundled(store, manifest)) return { status: "current" };
    if (manifest.revision < before.highestRevision) {
      return { status: "failed", reason: "The server offered older sources than you already had" };
    }
    if (manifest.sha256 === before.refused) {
      return { status: "failed", reason: "The newest sources did not start on this computer" };
    }
    if (
      before.active?.manifest.sha256 === manifest.sha256 &&
      readScript(store, manifest) !== null
    ) {
      return { status: "current" };
    }

    const code = new TextDecoder().decode(
      Bun.gunzipSync(await download(store, manifest.file, MAX_SOURCE_PACK_BYTES)),
    );
    if (createHash("sha256").update(code).digest("hex") !== manifest.sha256) {
      return { status: "failed", reason: "The source update did not match its signature" };
    }

    await change(store, () => ({ refused: manifest.sha256 }));
    const modules = await runSourcePack(code, manifest.sources);
    mkdirSync(store.dir, { recursive: true });
    await writeAtomicText(scriptPath(store, manifest), code);
    let undone = false;
    const after = await change(store, (state) => {
      // Someone undid the sources while this was downloading: what they chose stands.
      undone = state.hold;
      if (undone) return { refused: null };
      return {
        active: opened.signed,
        previous:
          state.active?.manifest.revision === manifest.revision ? state.previous : state.active,
        highestRevision: Math.max(state.highestRevision, manifest.revision),
        refused: null,
      };
    });
    removeOldScripts(store, after);
    if (undone) return { status: "skipped" };
    return { status: "updated", manifest, modules };
  } catch (error) {
    return { status: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
}

/** Go back one step: to the pack before this one, or to the bundled sources. */
export async function rollbackSourcePack(
  store: SourcePackStore,
): Promise<"none" | "previous" | "bundled"> {
  if (!activeSourcePack(store)) return "none";
  const state = await change(store, ({ previous }) => {
    const usable =
      previous !== null &&
      isNewerThanBundled(store, previous.manifest) &&
      readScript(store, previous.manifest) !== null;
    return { active: usable ? previous : null, previous: null, hold: true };
  });
  return state.active ? "previous" : "bundled";
}

/** Back to the bundled sources until a person asks for an update. */
export async function resetSourcePack(store: SourcePackStore): Promise<boolean> {
  const had = activeSourcePack(store) !== null;
  if (!had && !existsSync(store.statePath)) return false;
  await change(store, () => ({ active: null, previous: null, hold: true, refused: null }));
  rmSync(store.dir, { recursive: true, force: true });
  return had;
}

function removeOldScripts(store: SourcePackStore, state: SourcePackState): void {
  const keep = new Set(
    [state.active, state.previous].map((signed) => `${signed?.manifest.revision}.js`),
  );
  try {
    for (const name of readdirSync(store.dir)) {
      if (/^\d+\.js$/.test(name) && !keep.has(name)) rmSync(join(store.dir, name), { force: true });
    }
  } catch {
    // Only disk space: the next update tries again.
  }
}
