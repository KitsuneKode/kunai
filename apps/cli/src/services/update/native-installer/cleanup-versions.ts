import { existsSync } from "node:fs";
import { readdir, readlink, rm, rmdir, stat } from "node:fs/promises";
import { join } from "node:path";

import { readInstallManifest } from "../install-manifest";
import { compareCanonicalVersions, parseCanonicalVersion } from "../version";
import {
  getInstallLayoutPaths,
  parseVersionFromExecPath,
  VERSION_RETENTION_COUNT,
  versionBinaryPath,
  type InstallLayoutPaths,
} from "./install-layout";
import { cleanupAbandonedTransactions } from "./transaction";
import { readLockContent, tryAcquireVersionLock } from "./version-lock";

function compareSemverDesc(a: string, b: string): number {
  const left = parseCanonicalVersion(a);
  const right = parseCanonicalVersion(b);
  if (!left || !right) return 0;
  return compareCanonicalVersions(right, left);
}

async function listVersionDirs(versionsDir: string): Promise<string[]> {
  if (!existsSync(versionsDir)) return [];
  const entries = await readdir(versionsDir).catch(() => [] as string[]);
  const versions: string[] = [];
  for (const entry of entries) {
    const canonical = parseCanonicalVersion(entry);
    if (!canonical) continue;
    const binPath = join(
      versionsDir,
      canonical,
      process.platform === "win32" ? "kunai.exe" : "kunai",
    );
    if (existsSync(binPath)) versions.push(canonical);
  }
  return versions.sort(compareSemverDesc);
}

async function isVersionProtected(
  layout: InstallLayoutPaths,
  version: string,
  protectedPaths: Set<string>,
): Promise<boolean> {
  const versionPath = versionBinaryPath(layout, version);
  if (protectedPaths.has(versionPath)) return true;
  // A probe that cannot answer (locks dir unwritable, mkdir EACCES/EROFS) is
  // not evidence of "unlocked" — a version whose lock state is unknown stays.
  const lock = await tryAcquireVersionLock(layout, version).catch(() => null);
  if (lock === null) return true;
  if (!lock.acquired) return true;
  await lock.release();
  const content = await readLockContent(join(layout.locksDir, `${version}.lock`));
  if (content && content.pid !== process.pid) {
    try {
      process.kill(content.pid, 0);
      return true;
    } catch {
      // stale
    }
  }
  return false;
}

/**
 * Retain VERSION_RETENTION_COUNT newest eligible versions; delete older ones.
 * Fire-and-forget safe — errors are swallowed.
 */
export async function cleanupOldVersions(
  layout: InstallLayoutPaths = getInstallLayoutPaths(),
  execPath: string = process.execPath,
): Promise<void> {
  const protectedPaths = new Set<string>([execPath]);
  const runningVersion = parseVersionFromExecPath(execPath, layout);
  if (runningVersion) {
    protectedPaths.add(versionBinaryPath(layout, runningVersion));
  }

  try {
    if (existsSync(layout.launcherPath) && process.platform !== "win32") {
      try {
        const target = await readlink(layout.launcherPath);
        protectedPaths.add(target);
      } catch {
        // not a symlink
      }
    }
  } catch {
    // ignore
  }

  // Protect active + previous (explicit rollback candidate) from retention deletion.
  const manifest = await readInstallManifest(layout.configDir).catch(() => null);
  if (manifest?.activeVersion && parseCanonicalVersion(manifest.activeVersion)) {
    protectedPaths.add(versionBinaryPath(layout, manifest.activeVersion));
  }
  if (manifest?.previousVersion && parseCanonicalVersion(manifest.previousVersion)) {
    protectedPaths.add(versionBinaryPath(layout, manifest.previousVersion));
  }

  const versions = await listVersionDirs(layout.versionsDir);
  const protectedFlags = await Promise.all(
    versions.map((version) => isVersionProtected(layout, version, protectedPaths)),
  );
  const eligible = versions.filter((_version, index) => !protectedFlags[index]);

  const toDelete = eligible.slice(VERSION_RETENTION_COUNT);
  await Promise.all(
    toDelete.map((version) =>
      rm(join(layout.versionsDir, version), { recursive: true, force: true }).catch(() => {}),
    ),
  );

  await cleanupOrphanStaging(layout);
  await cleanupTempInstallFiles(layout);
  await cleanupAbandonedTransactions(layout).catch(() => {});
}

async function cleanupOrphanStaging(layout: InstallLayoutPaths): Promise<void> {
  if (!existsSync(layout.stagingRoot)) return;
  const oneHourAgo = Date.now() - 3_600_000;
  const stagingEntries = await readdir(layout.stagingRoot).catch(() => [] as string[]);
  await Promise.all(
    stagingEntries.map(async (entry) => {
      const path = join(layout.stagingRoot, entry);
      try {
        const s = await stat(path);
        // Age is the ONLY safe gate here. `cleanupOldVersions` runs fire-and-forget
        // and from other processes, and a live install's staging dir is empty between
        // `mkdir -p` and its first write — deleting empty dirs on sight would race it
        // away. Successful and failed installs already prune themselves eagerly via
        // `removeStagingAndPruneParents`, so this pass only reclaims true orphans.
        if (s.mtimeMs < oneHourAgo) {
          await rm(path, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    }),
  );
  // `rmdir` only succeeds when empty, so this cannot disturb an in-flight install.
  await rmdir(layout.stagingRoot).catch(() => {});
}

async function cleanupTempInstallFiles(layout: InstallLayoutPaths): Promise<void> {
  if (!existsSync(layout.versionsDir)) return;
  for (const version of await readdir(layout.versionsDir).catch(() => [] as string[])) {
    const canonical = parseCanonicalVersion(version);
    if (!canonical) continue;
    const dir = join(layout.versionsDir, canonical);
    const tmpEntries = (await readdir(dir).catch(() => [] as string[])).filter((entry) =>
      entry.includes(".tmp."),
    );
    await Promise.all(
      tmpEntries.map((entry) => rm(join(dir, entry), { force: true }).catch(() => {})),
    );
  }
}
