import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  DIFFERENCE_MANIFEST_NAME,
  embeddedReleaseKey,
  type ReleaseManifestName,
  verifyReleaseManifestSignature,
} from "../checksum-signature";
import { readInstallManifest, writeInstallManifestUnderActivation } from "../install-manifest";
import { reportInstallStep } from "../install-progress";
import { fetchLatestVersion } from "../latest-version";
import {
  detectPlatform,
  releaseAssetName,
  resolvePlatformLibc,
  resolveReleaseBinaryTarget,
  type PlatformLibc,
} from "../platform-assets";
import {
  startReleaseMarkerFetch,
  type ReleaseMarkerEnv,
  type ReleaseMarkerName,
} from "../release-marker";
import { pickChecksum, verifyChecksum } from "../self-replace";
import {
  compareCanonicalVersions,
  normalizeRequestedVersion,
  parseCanonicalVersion,
} from "../version";
import { withActivationLock } from "./activation-lock";
import { cleanupOldVersions } from "./cleanup-versions";
import {
  DEFAULT_BINARY_DOWNLOAD_POLICY,
  DEFAULT_CHECKSUM_DOWNLOAD_POLICY,
  DownloadError,
  downloadToFile,
  type DownloadProgress,
  type FetchLike,
} from "./download";
import {
  canActivateProfileVersion,
  DEFAULT_DL_BASE,
  getInstallLayoutPaths,
  removeStagingAndPruneParents,
  sameInstallLauncherPath,
  stagingDirForVersion,
  versionBinaryPath,
  type InstallLayoutPaths,
} from "./install-layout";
import {
  atomicInstallBinaryFromFile,
  captureLauncherSnapshot,
  discardLauncherSnapshot,
  restoreLauncherSnapshot,
  updateLauncher,
} from "./launcher";
import { isMuslEnvironmentSync } from "./musl";
import { extractReleaseArchiveFile, type ExtractedReleaseBinary } from "./release-archive";
import { applyReleaseDifference, releaseDifferenceName } from "./release-difference";
import {
  beginInstallTransaction,
  cleanupAbandonedTransactions,
  finishInstallTransaction,
} from "./transaction";
import { withVersionLock } from "./version-lock";
import { writeInstalledVersionMetadata } from "./version-metadata";

const retentionCleanups = new Set<Promise<void>>();

/** Retention passes {@link installLatest} has already started and not yet settled. */
export function drainInstallRetentionCleanups(): Promise<void> {
  return Promise.all(retentionCleanups).then(() => undefined);
}

export type InstallLatestResult =
  | { readonly status: "up-to-date"; readonly version: string }
  | {
      readonly status: "installed";
      readonly version: string;
      readonly versionPath: string;
      /**
       * The marker request, already started and never awaited here. Settles
       * within its timeout and never rejects. Absent when none was asked for
       * or an opt-out skipped it.
       */
      readonly releaseMarker?: Promise<void>;
    }
  | { readonly status: "superseded"; readonly activeVersion: string }
  | { readonly status: "skipped"; readonly reason: "lock-contention" }
  | { readonly status: "failed"; readonly error: string };

export type InstallLatestOptions = {
  readonly intent: "upgrade" | "install-latest" | "explicit";
  readonly version?: string;
  readonly force?: boolean;
  readonly dlBase?: string;
  readonly layout?: InstallLayoutPaths;
  readonly fetchImpl?: FetchLike;
  /** Supply a pin when exercising a source build. Compiled clients prefer their own pin. */
  readonly releasePublicKey?: string;
  readonly libc?: PlatformLibc;
  /**
   * Fetch this release's marker after a verified activation, so GitHub counts
   * the update. Only update paths ask for it; a fresh `kunai install` does not.
   */
  readonly releaseMarker?: ReleaseMarkerName;
  /** Opt-out env for the marker. Defaults to `process.env`. */
  readonly markerEnv?: ReleaseMarkerEnv;
};

const showDownload: DownloadProgress = (receivedBytes, totalBytes) =>
  reportInstallStep({ kind: "downloading", receivedBytes, totalBytes });

let inFlightInstall: Promise<InstallLatestResult> | null = null;

/**
 * Download, verify, and install the latest (or pinned) binary into the versioned
 * store, then update the launcher symlink. Module-level singleflight.
 */
export function installLatest(options: InstallLatestOptions): Promise<InstallLatestResult> {
  if (inFlightInstall) return inFlightInstall;
  const promise = installLatestImpl(options).finally(() => {
    reportInstallStep(null);
    if (inFlightInstall === promise) inFlightInstall = null;
  });
  inFlightInstall = promise;
  return promise;
}

async function installLatestImpl(options: InstallLatestOptions): Promise<InstallLatestResult> {
  const layout = options.layout ?? getInstallLayoutPaths();
  const manifest = await readInstallManifest(layout.configDir);
  const dlBase = options.dlBase ?? manifest?.downloadBaseUrl ?? DEFAULT_DL_BASE;
  const fetchImpl = options.fetchImpl ?? fetch;

  const resolved =
    options.version && options.version !== "latest"
      ? normalizeRequestedVersion(options.version)
      : parseCanonicalVersion((await fetchLatestVersion(fetchImpl)) ?? "");
  if (!resolved) {
    return { status: "failed", error: "Could not resolve target version." };
  }
  if (!canActivateProfileVersion(layout, resolved)) {
    return { status: "failed", error: "Windows profile installs require Kunai 0.4.0 or later." };
  }

  const { os, arch } = detectPlatform();
  if (!os || !arch) {
    return { status: "failed", error: "Could not detect OS/arch." };
  }

  const libc = options.libc ?? resolvePlatformLibc(os, os === "linux" && isMuslEnvironmentSync());
  const assetName = releaseAssetName(os, arch, libc);
  const releaseTarget = resolveReleaseBinaryTarget(os, arch, libc);
  const tag = `v${resolved}`;
  const downloadUrl = `${dlBase}/download/${tag}/${assetName}`;
  const checksumUrl = `${dlBase}/download/${tag}/SHA256SUMS`;
  // The gzip/zip name until the signed archive manifest says a smaller zstd
  // archive exists for this release (0.3.x and later); then that one.
  let archiveName = releaseTarget?.archiveName;
  let archiveUrl = archiveName ? `${dlBase}/download/${tag}/${archiveName}` : undefined;
  const archiveChecksumUrl = `${dlBase}/download/${tag}/SHA256SUMS.archives`;
  const versionPath = versionBinaryPath(layout, resolved);

  if (
    options.intent !== "upgrade" &&
    !options.force &&
    existsSync(versionPath) &&
    manifest?.activeVersion === resolved
  ) {
    return { status: "up-to-date", version: resolved };
  }

  try {
    const result = await withVersionLock(layout, resolved, async () => {
      if (options.intent === "upgrade") {
        // The launcher may be a symlink to this exact file. Check under the
        // version lock before writing the store, even if force was requested.
        const current = await readInstallManifest(layout.configDir);
        if (current?.method === "binary" && current.activeVersion === resolved) {
          return { status: "superseded" as const, activeVersion: resolved };
        }
      }
      await cleanupAbandonedTransactions(layout).catch(() => {});
      await rm(stagingDirForVersion(layout, resolved), { recursive: true, force: true }).catch(
        () => {},
      );

      const staging = join(
        stagingDirForVersion(layout, resolved),
        `txn-${process.pid}-${Date.now()}`,
      );
      await mkdir(staging, { recursive: true });

      const transaction = await beginInstallTransaction(layout, {
        kind:
          manifest?.activeVersion && manifest.activeVersion !== resolved ? "upgrade" : "install",
        version: resolved,
        stagingDir: staging,
      });

      const stagedBinary = join(staging, assetName);
      const stagedChecksums = join(staging, "SHA256SUMS");
      const stagedArchiveChecksums = join(staging, "SHA256SUMS.archives");
      let stagedArchive = archiveName ? join(staging, archiveName) : undefined;

      try {
        await downloadToFile({
          url: checksumUrl,
          destinationPath: stagedChecksums,
          fetchImpl,
          policy: DEFAULT_CHECKSUM_DOWNLOAD_POLICY,
        });
        const publicKey = embeddedReleaseKey || options.releasePublicKey;
        // The signature binds `resolved`: a correctly signed manifest from another
        // release, served at this tag, is rejected here before any archive download.
        const signedVersion: string = resolved;
        async function authenticatedManifest(
          name: ReleaseManifestName,
          path: string,
          url: string,
        ): Promise<string> {
          const bytes = await readFile(path);
          if (publicKey) {
            await downloadToFile({
              url: url + ".sig",
              destinationPath: path + ".sig",
              fetchImpl,
              policy: { ...DEFAULT_CHECKSUM_DOWNLOAD_POLICY, maxBytes: 64 },
            });
            verifyReleaseManifestSignature({
              version: signedVersion,
              name,
              manifest: bytes,
              signature: await readFile(path + ".sig"),
              spki: publicKey,
            });
          }
          return bytes.toString("utf8");
        }
        if (!publicKey)
          process.stderr.write(
            "Kunai has no embedded release signing key. Verifying SHA-256 checksums only.\n",
          );
        const sumsText = await authenticatedManifest("SHA256SUMS", stagedChecksums, checksumUrl);
        const expected = pickChecksum(sumsText, assetName);
        if (!expected) {
          throw new Error(`No checksum entry for ${assetName}`);
        }

        const smallStaging = join(staging, "small-update");
        async function fromDifference(wanted: string): Promise<ExtractedReleaseBinary | null> {
          const from =
            manifest?.method === "binary" ? parseCanonicalVersion(manifest.activeVersion) : null;
          const to = parseCanonicalVersion(signedVersion);
          if (!from || !releaseTarget || !to || compareCanonicalVersions(from, to) >= 0)
            return null;
          const oldBinaryPath = versionBinaryPath(layout, from);
          if (!existsSync(oldBinaryPath)) return null;
          await mkdir(smallStaging, { recursive: true });
          const listPath = join(smallStaging, DIFFERENCE_MANIFEST_NAME);
          const listUrl = `${dlBase}/download/${tag}/${DIFFERENCE_MANIFEST_NAME}`;
          await downloadToFile({
            url: listUrl,
            destinationPath: listPath,
            fetchImpl,
            policy: { ...DEFAULT_CHECKSUM_DOWNLOAD_POLICY, maxAttempts: 1 },
          });
          const list = await authenticatedManifest(DIFFERENCE_MANIFEST_NAME, listPath, listUrl);
          const name = releaseDifferenceName(assetName, from);
          const listed = pickChecksum(list, name);
          if (!listed) return null;
          const differencePath = join(smallStaging, name);
          const downloaded = await downloadToFile({
            url: `${dlBase}/download/${tag}/${name}`,
            destinationPath: differencePath,
            fetchImpl,
            policy: { ...DEFAULT_BINARY_DOWNLOAD_POLICY, maxBytes: releaseTarget.maxArchiveBytes },
            onProgress: showDownload,
          });
          if (!verifyChecksum(downloaded.sha256, listed)) return null;
          reportInstallStep({ kind: "checking" });
          const rebuilt = await applyReleaseDifference({
            differencePath,
            oldBinaryPath,
            outputPath: stagedBinary,
            target: releaseTarget,
          });
          return verifyChecksum(rebuilt.sha256, wanted) ? rebuilt : null;
        }
        // Whatever goes wrong with the small download, the full one below still runs.
        const rebuilt = await fromDifference(expected).catch(() => null);
        // The full download may need the space these take.
        await rm(smallStaging, { recursive: true, force: true }).catch(() => {});
        if (!rebuilt) await rm(stagedBinary, { force: true }).catch(() => {});

        let artifactSha256: string;
        let artifactSizeBytes: number;
        let archiveProvenance:
          | {
              readonly archiveName: string;
              readonly archiveSha256: string;
              readonly archiveSizeBytes: number;
              readonly archiveSourceUrl: string;
            }
          | undefined;

        let archiveManifestAvailable = Boolean(
          !rebuilt && releaseTarget && archiveName && archiveUrl && stagedArchive,
        );
        if (archiveManifestAvailable) {
          try {
            await downloadToFile({
              url: archiveChecksumUrl,
              destinationPath: stagedArchiveChecksums,
              fetchImpl,
              policy: DEFAULT_CHECKSUM_DOWNLOAD_POLICY,
            });
          } catch (error) {
            if (error instanceof DownloadError && (error.status === 404 || error.status === 410)) {
              archiveManifestAvailable = false;
            } else {
              throw error;
            }
          }
        }

        let expectedArchive: string | null | undefined;
        let archiveDownload: Awaited<ReturnType<typeof downloadToFile>> | undefined;
        if (
          archiveManifestAvailable &&
          releaseTarget &&
          archiveName &&
          archiveUrl &&
          stagedArchive
        ) {
          const archiveSums = await authenticatedManifest(
            "SHA256SUMS.archives",
            stagedArchiveChecksums,
            archiveChecksumUrl,
          );
          const zstdArchiveName = releaseTarget.zstdArchiveName;
          if (zstdArchiveName && pickChecksum(archiveSums, zstdArchiveName)) {
            archiveName = zstdArchiveName;
            archiveUrl = `${dlBase}/download/${tag}/${zstdArchiveName}`;
            stagedArchive = join(staging, zstdArchiveName);
          }
          expectedArchive = pickChecksum(archiveSums, archiveName);
          if (!expectedArchive) throw new Error(`No checksum entry for ${archiveName}`);
          try {
            archiveDownload = await downloadToFile({
              url: archiveUrl,
              destinationPath: stagedArchive,
              fetchImpl,
              policy: {
                ...DEFAULT_BINARY_DOWNLOAD_POLICY,
                maxBytes: releaseTarget.maxArchiveBytes,
              },
              onProgress: showDownload,
            });
          } catch (error) {
            if (error instanceof DownloadError && (error.status === 404 || error.status === 410)) {
              archiveManifestAvailable = false;
            } else {
              throw error;
            }
          }
        }

        if (rebuilt) {
          artifactSha256 = rebuilt.sha256;
          artifactSizeBytes = rebuilt.sizeBytes;
        } else if (
          archiveManifestAvailable &&
          archiveDownload &&
          expectedArchive &&
          releaseTarget &&
          archiveName &&
          archiveUrl &&
          stagedArchive
        ) {
          reportInstallStep({ kind: "checking" });
          if (!verifyChecksum(archiveDownload.sha256, expectedArchive)) {
            throw new Error(`Checksum mismatch for ${archiveName}`);
          }

          const extracted = await extractReleaseArchiveFile({
            archivePath: stagedArchive,
            archiveName,
            target: releaseTarget,
            outputPath: stagedBinary,
          });
          artifactSha256 = extracted.sha256;
          artifactSizeBytes = extracted.sizeBytes;
          if (!verifyChecksum(artifactSha256, expected)) {
            throw new Error(`Checksum mismatch for extracted ${assetName}`);
          }
          archiveProvenance = {
            archiveName,
            archiveSha256: archiveDownload.sha256,
            archiveSizeBytes: archiveDownload.sizeBytes,
            archiveSourceUrl: archiveUrl,
          };
        } else {
          const downloaded = await downloadToFile({
            url: downloadUrl,
            destinationPath: stagedBinary,
            fetchImpl,
            policy: DEFAULT_BINARY_DOWNLOAD_POLICY,
            onProgress: showDownload,
          });
          reportInstallStep({ kind: "checking" });
          if (!verifyChecksum(downloaded.sha256, expected)) {
            throw new Error(`Checksum mismatch for ${assetName}`);
          }
          artifactSha256 = downloaded.sha256;
          artifactSizeBytes = downloaded.sizeBytes;
        }

        reportInstallStep({ kind: "installing" });
        const publishVersion = async () => {
          await mkdir(dirname(versionPath), { recursive: true });
          await atomicInstallBinaryFromFile(stagedBinary, versionPath);
          await writeInstalledVersionMetadata(layout, {
            schemaVersion: 1,
            version: resolved,
            target: releaseTarget?.id ?? `${os}-${arch}`,
            artifactName: assetName,
            artifactSha256,
            sizeBytes: artifactSizeBytes,
            sourceUrl: downloadUrl,
            ...archiveProvenance,
            verification: "release-checksum",
            installedAt: new Date().toISOString(),
          });
        };
        // Inside a profile, publication waits until the activation lock has
        // verified the manifest's launcher — a foreign profile must not gain
        // a payload it will refuse.
        if (layout.profileDir === undefined) await publishVersion();

        const activated = await withActivationLock(layout, resolved, async () => {
          // Another version may have activated while this version downloaded.
          // Re-read shared state only after winning the cross-version lock.
          const activeManifest = await readInstallManifest(layout.configDir);
          const ownershipChanged =
            activeManifest?.method !== undefined && activeManifest.method !== "binary";
          const nativeInstallWasRemoved = manifest !== null && activeManifest === null;
          const nativeInstallWasNeverOwner =
            manifest?.method !== undefined && manifest.method !== "binary";
          if (ownershipChanged || nativeInstallWasRemoved || nativeInstallWasNeverOwner) {
            throw new Error(
              "Install ownership changed while downloading; refusing to replace a non-native publication",
            );
          }
          const activeVersion =
            activeManifest && parseCanonicalVersion(activeManifest.activeVersion);
          if (options.intent !== "explicit" && activeVersion) {
            const order = compareCanonicalVersions(resolved, activeVersion);
            if (order < 0 || (order === 0 && options.intent === "upgrade")) {
              return { status: "superseded" as const, activeVersion };
            }
          }
          // Inside a profile the configured launcher is authoritative; a
          // manifest pointing elsewhere is refused rather than trusted.
          if (
            layout.profileDir !== undefined &&
            activeManifest !== null &&
            !sameInstallLauncherPath(activeManifest.launcherPath, layout.launcherPath)
          ) {
            throw new Error(
              `install.json launcher ${activeManifest.launcherPath} disagrees with the profile's configured launcher ${layout.launcherPath}`,
            );
          }
          if (layout.profileDir !== undefined) await publishVersion();
          const launcherPath =
            layout.profileDir !== undefined
              ? layout.launcherPath
              : (activeManifest?.launcherPath ?? layout.launcherPath);
          const launcherSnapshot = await captureLauncherSnapshot(launcherPath);
          let preserveSnapshot = false;

          try {
            await updateLauncher({
              launcherPath,
              versionPath,
              profileVersion: layout.profileDir === undefined ? undefined : resolved,
            });
            await writeInstallManifestUnderActivation(
              {
                method: "binary",
                activeVersion: resolved,
                launcherPath,
                versionedPath: versionPath,
                downloadBaseUrl: dlBase,
                target: releaseTarget?.id ?? `${os}-${arch}`,
                artifactName: assetName,
                artifactSha256,
                artifactSizeBytes,
                artifactSourceUrl: downloadUrl,
                ...archiveProvenance,
                ...(activeManifest?.activeVersion && activeManifest.activeVersion !== resolved
                  ? { previousVersion: activeManifest.activeVersion }
                  : {}),
              },
              layout,
            );
          } catch (manifestError) {
            try {
              await restoreLauncherSnapshot(launcherSnapshot);
            } catch (restoreError) {
              preserveSnapshot = true;
              const recoveryFailure = new Error(
                "Install manifest commit and launcher restoration both failed",
                { cause: restoreError },
              );
              Object.assign(recoveryFailure, { errors: [manifestError, restoreError] });
              throw recoveryFailure;
            }
            throw manifestError;
          } finally {
            if (!preserveSnapshot) {
              await discardLauncherSnapshot(launcherSnapshot).catch(() => {});
            }
          }
        });

        await finishInstallTransaction(layout, transaction.id);
        await removeStagingAndPruneParents(staging, layout.stagingRoot);

        if (activated === null) {
          return { status: "skipped" as const, reason: "lock-contention" as const };
        }
        if (activated) return activated;

        // Fire-and-forget must never reject: a cleanup failure surfacing as an
        // unhandled rejection would turn a completed install into a crash.
        // The promise stays reachable so a test can delete the layout only
        // after retention has finished creating lock directories.
        const retentionCleanup = cleanupOldVersions(layout).catch(() => {});
        retentionCleanups.add(retentionCleanup);
        void retentionCleanup.finally(() => {
          retentionCleanups.delete(retentionCleanup);
        });

        // Started, not awaited: the update is already complete and verified,
        // and the marker can neither delay nor fail it.
        const releaseMarker = options.releaseMarker
          ? startReleaseMarkerFetch({
              dlBase,
              version: resolved,
              marker: options.releaseMarker,
              env: options.markerEnv,
              fetchImpl: (url, init) => fetchImpl(url, init),
            })
          : null;

        return {
          status: "installed" as const,
          version: resolved,
          versionPath,
          releaseMarker: releaseMarker ?? undefined,
        };
      } catch (error) {
        await finishInstallTransaction(layout, transaction.id).catch(() => {});
        await removeStagingAndPruneParents(staging, layout.stagingRoot);
        throw error;
      }
    });

    if (result === null) {
      return { status: "skipped", reason: "lock-contention" };
    }

    return result;
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export type SetupMessage = {
  readonly level: "info" | "warn" | "error";
  readonly message: string;
};

/** PATH and launcher diagnostics after install. */
export async function checkInstall(
  layout: InstallLayoutPaths = getInstallLayoutPaths(),
): Promise<SetupMessage[]> {
  const messages: SetupMessage[] = [];
  const pathEnv = process.env.PATH ?? "";
  const binDir = dirname(layout.launcherPath);

  if (!existsSync(layout.launcherPath)) {
    messages.push({ level: "error", message: `Launcher missing: ${layout.launcherPath}` });
    return messages;
  }

  if (!pathEnv.split(":").includes(binDir) && !pathEnv.split(";").includes(binDir)) {
    messages.push({
      level: "warn",
      message: `Add ${binDir} to your PATH, then restart your shell.`,
    });
  } else {
    messages.push({ level: "info", message: `Launcher ready at ${layout.launcherPath}` });
  }

  return messages;
}
