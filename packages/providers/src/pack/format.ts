/**
 * A source pack is every source except YouTube, bundled into one script that an
 * installed Kunai can download. It ships a source fix without an app release.
 *
 * It is code, so it is signed with the release key, like the app itself. The
 * hotfix manifest (`shared/manifest-bundle.ts`) stays the channel for data:
 * mirrors, order, and switching a source off.
 */
import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  type LooseJsonValue,
} from "../shared/json-value";

/**
 * What a pack and the app expect from each other: the provider module contract,
 * `PACK_BUILTINS`, and the keys in `@kunai/core` `across-copies.ts`. Raise it
 * only when an installed app could not run a new pack; those apps then keep the
 * sources they have until they update.
 */
export const SOURCE_PACK_API = 1;
export const SOURCE_PACK_MANIFEST_NAME = "sources.json";
export const MAX_SOURCE_PACK_MANIFEST_BYTES = 16 * 1024;
/** The first pack was 430 KB. This only stops a runaway download. */
export const MAX_SOURCE_PACK_BYTES = 8 * 1024 * 1024;

export type SourcePackManifest = {
  readonly schemaVersion: 1;
  readonly api: number;
  /** Commit time in seconds. A build of the app knows its own, so newer wins. */
  readonly revision: number;
  /** Gzipped script, published beside the manifest. */
  readonly file: string;
  /** Of the script itself, not the gzip file. */
  readonly sha256: string;
  readonly commit: string;
  readonly sources: readonly string[];
};

export type SignedSourcePackManifest = {
  /** Base64 Ed25519 over `sourcePackStatement(manifest)`. */
  readonly signature: string;
  readonly manifest: SourcePackManifest;
};

export function sourcePackFileName(revision: number): string {
  return `sources-${revision}.js.gz`;
}

/**
 * The exact bytes the signature covers. The first line keeps a signature made
 * for a release checksum file from ever counting for a pack, and the other way
 * round. Verifiers rebuild this from the fields they use.
 */
export function sourcePackStatement(manifest: SourcePackManifest): string {
  return [
    "kunai-source-pack v1",
    `api: ${manifest.api}`,
    `revision: ${manifest.revision}`,
    `file: ${manifest.file}`,
    `sha256: ${manifest.sha256}`,
    `commit: ${manifest.commit}`,
    `sources: ${manifest.sources.join(" ")}`,
    "",
  ].join("\n");
}

/** Shape only. The caller checks the signature before it trusts any field. */
export function parseSignedSourcePackManifest(
  raw: LooseJsonValue,
): SignedSourcePackManifest | null {
  if (!isJsonObject(raw) || !isJsonString(raw.signature) || !isJsonObject(raw.manifest)) {
    return null;
  }
  const { schemaVersion, api, revision, file, sha256, commit, sources } = raw.manifest;
  if (
    schemaVersion !== 1 ||
    !isJsonNumber(api) ||
    !isJsonNumber(revision) ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    file !== sourcePackFileName(revision) ||
    !isJsonString(sha256) ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    !isJsonString(commit) ||
    !/^[0-9a-f]{40}$/.test(commit) ||
    !Array.isArray(sources)
  ) {
    return null;
  }
  const ids = sources.filter(
    (id): id is string => isJsonString(id) && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id),
  );
  if (ids.length === 0 || ids.length !== sources.length) return null;
  return {
    signature: raw.signature,
    manifest: { schemaVersion: 1, api, revision, file, sha256, commit, sources: ids },
  };
}
