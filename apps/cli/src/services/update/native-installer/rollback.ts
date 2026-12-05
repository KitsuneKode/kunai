import { existsSync } from "node:fs";
import { readdir, readlink } from "node:fs/promises";
import { join } from "node:path";

import {
  readInstallManifest,
  sameInstallManifestPublication,
  writeInstallManifestUnderActivation,
  type InstallManifest,
} from "../install-manifest";
import { parseCanonicalVersion } from "../version";
import { withActivationLock } from "./activation-lock";
import {
  canActivateProfileVersion,
  getInstallLayoutPaths,
  sameInstallLauncherPath,
  versionBinaryPath,
  type InstallLayoutPaths,
} from "./install-layout";
import {
  captureLauncherSnapshot,
  discardLauncherSnapshot,
  restoreLauncherSnapshot,
  updateLauncher,
  type LauncherSnapshot,
} from "./launcher";
import { beginInstallTransaction, finishInstallTransaction } from "./transaction";
import { inspectVersionLock, withVersionLock } from "./version-lock";
import { verifyStoredVersion } from "./version-metadata";

export interface RollbackCandidate {
  readonly version: string;
  readonly versionPath: string;
  readonly target: string;
  readonly artifactName: string;
  readonly artifactSha256: string;
  readonly sizeBytes: number;
  readonly sourceUrl: string;
  readonly archiveName?: string;
  readonly archiveSha256?: string;
  readonly archiveSizeBytes?: number;
  readonly archiveSourceUrl?: string;
  readonly installedAt: string;
  readonly active: boolean;
  readonly previous: boolean;
  readonly lockStatus: "missing" | "stale";
}

export type RollbackRefuseCode =
  | "missing-manifest"
  | "non-native"
  | "no-previous"
  | "invalid-version"
  | "already-active"
  | "missing"
  | "corrupt"
  | "locked"
  | "ownership-changed"
  | "not-candidate";

export type RollbackPlanResult =
  | {
      readonly status: "ready";
      readonly fromVersion: string;
      readonly fromManifest: InstallManifest;
      readonly candidate: RollbackCandidate;
    }
  | {
      readonly status: "refused";
      readonly reason: string;
      readonly code: RollbackRefuseCode;
    };

export type RollbackExecuteResult =
  | { readonly status: "rolled-back"; readonly fromVersion: string; readonly toVersion: string }
  | { readonly status: "dry-run"; readonly fromVersion: string; readonly toVersion: string }
  | {
      readonly status: "refused";
      readonly reason: string;
      readonly code: RollbackRefuseCode;
    }
  | { readonly status: "failed"; readonly error: string };

export type RollbackOptions = {
  readonly to?: string;
  readonly dryRun?: boolean;
  readonly layout?: InstallLayoutPaths;
  /** Test/embedding seam; production uses the shared lock default. */
  readonly activationLockTimeoutMs?: number;
  /** Test/embedding seam fired when rollback starts activation acquisition. */
  readonly onActivationAcquireAttempt?: () => void;
};

type RollbackRefusal = Extract<RollbackExecuteResult, { readonly status: "refused" }>;

/**
 * Inside a profile the configured launcher is authoritative — a manifest that
 * names a different launcher is never trusted as a rollback publication.
 */
function profileLauncherRefusal(
  layout: InstallLayoutPaths,
  manifest: InstallManifest,
): RollbackRefusal | undefined {
  if (
    layout.profileDir === undefined ||
    sameInstallLauncherPath(manifest.launcherPath, layout.launcherPath)
  ) {
    return undefined;
  }
  return {
    status: "refused",
    code: "ownership-changed",
    reason: `install.json launcher ${manifest.launcherPath} disagrees with the profile's configured launcher ${layout.launcherPath}`,
  };
}

/**
 * Both halves of a profile rollback failed: publication threw and the launcher
 * snapshot could not be restored. Surface both errors; when the snapshot is a
 * file backup, name where it was retained.
 */
export function rollbackLauncherRecoveryError(
  snapshot: LauncherSnapshot,
  errors: { readonly publicationError: unknown; readonly restoreError: unknown },
): AggregateError {
  return new AggregateError(
    [errors.publicationError, errors.restoreError],
    `Rollback publication failed: ${String(errors.publicationError)}; launcher restoration failed: ${String(errors.restoreError)}.${
      snapshot.kind === "file" ? ` Backup retained at ${snapshot.backupPath}.` : ""
    }`,
  );
}

async function listInstalledVersions(
  layout: Pick<InstallLayoutPaths, "versionsDir" | "binaryFileName">,
): Promise<string[]> {
  if (!existsSync(layout.versionsDir)) return [];
  const entries = await readdir(layout.versionsDir).catch(() => [] as string[]);
  const versions: string[] = [];
  for (const entry of entries) {
    const canonical = parseCanonicalVersion(entry);
    if (!canonical) continue;
    if (existsSync(versionBinaryPath(layout, canonical))) versions.push(canonical);
  }
  return versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/**
 * Local checksum-verified versions eligible for rollback listing.
 * Never downloads. Versions with an active lock are excluded.
 */
export async function listRollbackCandidates(
  layout: InstallLayoutPaths = getInstallLayoutPaths(),
): Promise<readonly RollbackCandidate[]> {
  const manifest = await readInstallManifest(layout.configDir);
  const versions = await listInstalledVersions(layout);
  const candidates = (
    await Promise.all(
      versions.map(async (version) => {
        // Payloads too old to infer their profile can never be rollback targets.
        if (!canActivateProfileVersion(layout, version)) return null;
        const verification = await verifyStoredVersion(layout, version);
        if (verification.status !== "verified") return null;

        const lock = await inspectVersionLock(layout, version);
        if (lock.status === "active") return null;

        return {
          version,
          versionPath: versionBinaryPath(layout, version),
          target: verification.metadata.target,
          artifactName: verification.metadata.artifactName,
          artifactSha256: verification.metadata.artifactSha256,
          sizeBytes: verification.metadata.sizeBytes,
          sourceUrl: verification.metadata.sourceUrl,
          ...(verification.metadata.archiveName
            ? { archiveName: verification.metadata.archiveName }
            : {}),
          ...(verification.metadata.archiveSha256
            ? { archiveSha256: verification.metadata.archiveSha256 }
            : {}),
          ...(verification.metadata.archiveSizeBytes !== undefined
            ? { archiveSizeBytes: verification.metadata.archiveSizeBytes }
            : {}),
          ...(verification.metadata.archiveSourceUrl
            ? { archiveSourceUrl: verification.metadata.archiveSourceUrl }
            : {}),
          installedAt: verification.metadata.installedAt,
          active: manifest?.activeVersion === version,
          previous: manifest?.previousVersion === version,
          lockStatus: lock.status === "stale" ? "stale" : "missing",
        };
      }),
    )
  ).filter((candidate): candidate is RollbackCandidate => candidate !== null);

  return candidates;
}

async function diagnoseTargetRefusal(
  layout: InstallLayoutPaths,
  version: string,
): Promise<Extract<RollbackPlanResult, { status: "refused" }>> {
  const binaryPath = versionBinaryPath(layout, version);
  if (!existsSync(binaryPath) && !existsSync(join(layout.versionsDir, version))) {
    return {
      status: "refused",
      code: "missing",
      reason: `Version ${version} is not present in the local version store`,
    };
  }

  const lock = await inspectVersionLock(layout, version);
  if (lock.status === "active") {
    return {
      status: "refused",
      code: "locked",
      reason: `Version ${version} is locked by a live process`,
    };
  }

  const verification = await verifyStoredVersion(layout, version);
  if (verification.status === "missing-binary" || verification.status === "missing-metadata") {
    return {
      status: "refused",
      code: "missing",
      reason: verification.detail,
    };
  }
  if (
    verification.status === "checksum-mismatch" ||
    verification.status === "size-mismatch" ||
    verification.status === "invalid-metadata" ||
    verification.status === "untrusted-metadata"
  ) {
    return {
      status: "refused",
      code: "corrupt",
      reason: verification.detail,
    };
  }

  return {
    status: "refused",
    code: "not-candidate",
    reason: `Version ${version} is not an eligible rollback candidate`,
  };
}

/**
 * Read-only rollback plan. Does not mutate launcher, manifest, locks, or store.
 */
export async function planRollback(
  layoutOrOptions: InstallLayoutPaths | RollbackOptions = {},
  maybeOptions?: RollbackOptions,
): Promise<RollbackPlanResult> {
  const options: RollbackOptions =
    layoutOrOptions && "versionsDir" in layoutOrOptions
      ? { ...maybeOptions, layout: layoutOrOptions }
      : (layoutOrOptions as RollbackOptions);
  const layout = options.layout ?? getInstallLayoutPaths();

  const manifest = await readInstallManifest(layout.configDir);
  if (!manifest) {
    return {
      status: "refused",
      code: "missing-manifest",
      reason: "No install manifest found; rollback requires a native binary install",
    };
  }
  if (manifest.method !== "binary") {
    return {
      status: "refused",
      code: "non-native",
      reason: `Rollback is only supported for native binary installs (found ${manifest.method})`,
    };
  }
  const launcherRefusal = profileLauncherRefusal(layout, manifest);
  if (launcherRefusal) return launcherRefusal;

  let targetVersion: string;
  if (options.to !== undefined) {
    const canonical = parseCanonicalVersion(options.to);
    if (!canonical) {
      return {
        status: "refused",
        code: "invalid-version",
        reason: `Invalid rollback version: ${options.to}`,
      };
    }
    targetVersion = canonical;
  } else if (manifest.previousVersion) {
    targetVersion = manifest.previousVersion;
  } else {
    return {
      status: "refused",
      code: "no-previous",
      reason: "No previousVersion recorded in the install manifest",
    };
  }

  if (targetVersion === manifest.activeVersion) {
    return {
      status: "refused",
      code: "already-active",
      reason: `Version ${targetVersion} is already active`,
    };
  }

  if (!canActivateProfileVersion(layout, targetVersion)) {
    return {
      status: "refused",
      code: "not-candidate",
      reason: "Windows profile installs require Kunai 0.4.0 or later.",
    };
  }

  const candidates = await listRollbackCandidates(layout);
  const candidate = candidates.find((entry) => entry.version === targetVersion);
  if (!candidate) {
    return diagnoseTargetRefusal(layout, targetVersion);
  }

  return {
    status: "ready",
    fromVersion: manifest.activeVersion,
    fromManifest: manifest,
    candidate,
  };
}

async function restoreLauncher(
  launcherPath: string,
  previousTarget: string | null,
  platform: NodeJS.Platform,
): Promise<void> {
  if (!previousTarget) return;
  await updateLauncher({ launcherPath, versionPath: previousTarget, platform });
}

async function readLauncherTarget(launcherPath: string): Promise<string | null> {
  if (!existsSync(launcherPath)) return null;
  if (process.platform === "win32") return null;
  try {
    return await readlink(launcherPath);
  } catch {
    return null;
  }
}

/**
 * Activate a local verified version. Never downloads historical binaries.
 * Reverifies under a rollback transaction + version lock before swapping.
 */
export async function executeRollback(
  layoutOrOptions: InstallLayoutPaths | RollbackOptions = {},
  maybeOptions?: RollbackOptions,
): Promise<RollbackExecuteResult> {
  const options: RollbackOptions =
    layoutOrOptions && "versionsDir" in layoutOrOptions
      ? { ...maybeOptions, layout: layoutOrOptions }
      : (layoutOrOptions as RollbackOptions);
  const layout = options.layout ?? getInstallLayoutPaths();

  const plan = await planRollback({ ...options, layout });
  if (plan.status === "refused") {
    return plan;
  }

  if (options.dryRun) {
    return {
      status: "dry-run",
      fromVersion: plan.fromVersion,
      toVersion: plan.candidate.version,
    };
  }

  const { candidate } = plan;

  try {
    const locked = await withVersionLock(
      layout,
      candidate.version,
      async () => {
        const transaction = await beginInstallTransaction(layout, {
          kind: "rollback",
          version: candidate.version,
        });

        try {
          const reverify = await verifyStoredVersion(layout, candidate.version);
          if (reverify.status !== "verified") {
            throw new Error(
              reverify.status === "missing-binary" || reverify.status === "missing-metadata"
                ? reverify.detail
                : `Rollback re-verification failed: ${reverify.detail}`,
            );
          }

          const activated = await withActivationLock(
            layout,
            candidate.version,
            async () => {
              const manifest = await readInstallManifest(layout.configDir);
              if (!manifest || !sameInstallManifestPublication(manifest, plan.fromManifest)) {
                return {
                  status: "refused" as const,
                  code: "ownership-changed" as const,
                  reason: "Install ownership changed after rollback planning; refusing activation",
                };
              }
              // Inside a profile the configured launcher is authoritative;
              // a manifest pointing elsewhere is refused, not trusted.
              const launcherRefusal = profileLauncherRefusal(layout, manifest);
              if (launcherRefusal) return launcherRefusal;
              const launcherPath =
                layout.profileDir !== undefined ? layout.launcherPath : manifest.launcherPath;
              if (manifest.activeVersion === candidate.version) {
                return {
                  status: "refused" as const,
                  code: "already-active" as const,
                  reason: `Version ${candidate.version} is already active`,
                };
              }
              const previousLauncherTarget =
                (await readLauncherTarget(launcherPath)) ??
                manifest.versionedPath ??
                versionBinaryPath(layout, manifest.activeVersion);
              const profileSnapshot =
                layout.profileDir === undefined
                  ? undefined
                  : await captureLauncherSnapshot(launcherPath);
              let preserveProfileSnapshot = false;

              try {
                await updateLauncher({
                  launcherPath,
                  versionPath: versionBinaryPath(layout, reverify.metadata.version),
                  profileVersion:
                    layout.profileDir === undefined ? undefined : reverify.metadata.version,
                });
                await writeInstallManifestUnderActivation(
                  {
                    method: "binary",
                    activeVersion: reverify.metadata.version,
                    previousVersion: manifest.activeVersion,
                    launcherPath,
                    versionedPath: versionBinaryPath(layout, reverify.metadata.version),
                    downloadBaseUrl: manifest.downloadBaseUrl,
                    target: reverify.metadata.target,
                    artifactName: reverify.metadata.artifactName,
                    artifactSha256: reverify.metadata.artifactSha256,
                    artifactSizeBytes: reverify.metadata.sizeBytes,
                    artifactSourceUrl: reverify.metadata.sourceUrl,
                    ...(reverify.metadata.archiveName
                      ? { archiveName: reverify.metadata.archiveName }
                      : {}),
                    ...(reverify.metadata.archiveSha256
                      ? { archiveSha256: reverify.metadata.archiveSha256 }
                      : {}),
                    ...(reverify.metadata.archiveSizeBytes !== undefined
                      ? { archiveSizeBytes: reverify.metadata.archiveSizeBytes }
                      : {}),
                    ...(reverify.metadata.archiveSourceUrl
                      ? { archiveSourceUrl: reverify.metadata.archiveSourceUrl }
                      : {}),
                    managedPaths: manifest.managedPaths,
                    ...(manifest.observedProvenance
                      ? { observedProvenance: manifest.observedProvenance }
                      : {}),
                  },
                  layout,
                );
              } catch (error) {
                if (profileSnapshot) {
                  try {
                    await restoreLauncherSnapshot(profileSnapshot);
                  } catch (restoreError) {
                    preserveProfileSnapshot = true;
                    throw rollbackLauncherRecoveryError(profileSnapshot, {
                      publicationError: error,
                      restoreError,
                    });
                  }
                } else {
                  await restoreLauncher(launcherPath, previousLauncherTarget, process.platform);
                }
                throw error;
              } finally {
                if (profileSnapshot && !preserveProfileSnapshot) {
                  await discardLauncherSnapshot(profileSnapshot).catch(() => {});
                }
              }

              return {
                status: "rolled-back" as const,
                fromVersion: manifest.activeVersion,
                toVersion: candidate.version,
              };
            },
            {
              timeoutMs: options.activationLockTimeoutMs,
              onAcquireAttempt: options.onActivationAcquireAttempt,
            },
          );

          if (activated === null) {
            throw new Error(`Activation lock held while rolling back to ${candidate.version}`);
          }

          await finishInstallTransaction(layout, transaction.id);
          return activated;
        } catch (error) {
          await finishInstallTransaction(layout, transaction.id).catch(() => {});
          throw error;
        }
      },
      { requireLock: true },
    );

    if (locked === null) {
      return {
        status: "refused",
        code: "locked",
        reason: `Version ${candidate.version} is locked by a live process`,
      };
    }

    return locked;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // A recovery AggregateError carries two real failures; classifying either
    // as locked/missing/corrupt would misreport what actually happened.
    if (error instanceof AggregateError) {
      return { status: "failed", error: message };
    }
    if (/locked|(?:Install|Activation) lock held/i.test(message)) {
      return {
        status: "refused",
        code: "locked",
        reason: message,
      };
    }
    if (/missing|not present/i.test(message)) {
      return { status: "refused", code: "missing", reason: message };
    }
    if (/checksum|size-mismatch|re-verification|untrusted|invalid-metadata/i.test(message)) {
      return { status: "refused", code: "corrupt", reason: message };
    }
    return { status: "failed", error: message };
  }
}
