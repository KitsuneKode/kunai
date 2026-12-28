import { existsSync } from "node:fs";

import { readStandaloneAnalyticsConsented } from "@/services/persistence/standalone-config";
import { getKunaiPaths } from "@kunai/storage";

import {
  readInstallManifest,
  withInstallManifestPublication,
  writeInstallManifestUnderActivation,
  type InstallManifest,
  type WriteInstallManifestInput,
} from "./install-manifest";
import { detectInstallMethod, type InstallMethodKind } from "./install-method";
import { getInstallDiagnostics } from "./native-installer/install-diagnostic";
import { installLatest } from "./native-installer/install-latest";
import { migrateFlatInstall } from "./native-installer/migrate-flat-install";
import { isMuslEnvironmentSync } from "./native-installer/musl";
import { detectPlatform, resolvePlatformLibc } from "./platform-assets";
import { resolveLatestVersion } from "./resolve-latest-version";
import { inspectPackageInstall, type PackageInstallEvidence } from "./run-install";
import { showInstallProgress } from "./upgrade-line";
import { planUpgrade } from "./upgrade-planner";
import { normalizeRequestedVersion } from "./version";

const DEFAULT_DL_BASE = "https://github.com/KitsuneKode/kunai/releases";

export type RunUpgradeOptions = {
  readonly checkOnly?: boolean;
  readonly plain?: boolean;
  readonly currentVersion: string;
  /** Test seam. Mirrors `RunInstallPorts` so both commands share one shape. */
  readonly ports?: Partial<RunUpgradePorts>;
};

export interface RunUpgradePorts {
  readonly readInstallManifest: () => Promise<InstallManifest | null>;
  readonly resolveLatestVersion: (channel: InstallMethodKind) => Promise<string | null>;
  readonly runCommand: (command: readonly string[]) => Promise<number>;
  /**
   * Reads back what the package manager actually installed. Shared with
   * `runInstall` so both commands verify against one implementation.
   */
  readonly inspectPackageInstall: (method: "npm" | "bun") => Promise<PackageInstallEvidence | null>;
  readonly writeInstallManifest: (manifest: WriteInstallManifestInput) => Promise<void>;
  readonly withManifestPublication: <T>(version: string, fn: () => Promise<T>) => Promise<T | null>;
  /** Usage analytics is on; only then is `update.marker` fetched. */
  readonly readAnalyticsConsented: () => Promise<boolean>;
}

export async function runUpgradeCommand(argv: readonly string[], currentVersion: string) {
  if (argv.some((arg) => !["--check", "--plain"].includes(arg))) {
    console.log("Usage: kunai update [--check] [--plain]  (alias: kunai upgrade)");
    return argv.includes("--help") || argv.includes("-h") ? 0 : 1;
  }
  return runUpgrade({
    currentVersion,
    checkOnly: argv.includes("--check"),
    plain: argv.includes("--plain"),
  });
}

const defaultPorts: RunUpgradePorts = {
  readInstallManifest: () => readInstallManifest(),
  resolveLatestVersion,
  runCommand: (command) => Bun.spawn([...command], { stdout: "inherit", stderr: "inherit" }).exited,
  inspectPackageInstall,
  writeInstallManifest: (manifest) => writeInstallManifestUnderActivation(manifest),
  withManifestPublication: (version, fn) => withInstallManifestPublication(version, fn),
  readAnalyticsConsented: readStandaloneAnalyticsConsented,
};

/**
 * Channel-aware `kunai upgrade`. Reads the install manifest (or falls back to the
 * `detectInstallMethod` heuristic), resolves the latest version, and either
 * installs into the versioned store (binary) or shells out to npm/bun.
 * Returns a process exit code.
 */
export async function runUpgrade(opts: RunUpgradeOptions): Promise<number> {
  const ports: RunUpgradePorts = { ...defaultPorts, ...opts.ports };
  const manifest = await ports.readInstallManifest();

  // A live profile run may only upgrade its own versioned binary install.
  // With no manifest, a different method, or a flat layout, upgrading would
  // reach past the profile into an account-wide installation.
  if (
    !opts.checkOnly &&
    opts.ports === undefined &&
    getKunaiPaths().profileDir !== undefined &&
    (!manifest || manifest.method !== "binary" || !manifest.versionedPath)
  ) {
    console.error(
      "This profile has no native binary install to upgrade. Install into the profile with `kunai install` or the installer script instead.",
    );
    return 1;
  }

  const channel = manifest?.method ?? detectInstallMethod({ fileExists: existsSync }).kind;
  const binPath = manifest?.launcherPath ?? process.execPath;
  const dlBase = manifest?.downloadBaseUrl ?? DEFAULT_DL_BASE;

  if (opts.checkOnly) {
    const diagnostics = await getInstallDiagnostics();
    for (const d of diagnostics) {
      const prefix = d.level === "error" ? "Error" : d.level === "warn" ? "Warning" : "Info";
      console.log(`${prefix}: ${d.message}`);
    }
  }

  const env = opts.plain ? { ...process.env, KUNAI_PLAIN: "1" } : process.env;
  const hideCheck = showInstallProgress(process.stdout, env, Date.now, "Checking for updates");
  const latest = await ports.resolveLatestVersion(channel).finally(hideCheck);
  if (!latest) {
    console.error("Could not resolve the latest version (network/API). Try again later.");
    return 1;
  }

  const { os, arch } = detectPlatform();
  const libc = resolvePlatformLibc(os, os === "linux" && isMuslEnvironmentSync());
  const plan = planUpgrade({
    channel,
    currentVersion: opts.currentVersion,
    latestVersion: latest,
    binPath,
    dlBase,
    os,
    arch,
    libc,
  });

  if (plan.kind === "up-to-date") {
    console.log(`kunai is up to date (${opts.currentVersion}).`);
    return 0;
  }

  console.log(`Kunai ${latest} is out. You have ${opts.currentVersion}.`);
  if (opts.checkOnly) return 0;

  if (plan.kind === "manual") {
    console.log(plan.message);
    return 0;
  }

  if (plan.kind === "exec") {
    const result = await ports.withManifestPublication(opts.currentVersion, async () => {
      const code = await ports.runCommand(plan.command);
      if (code !== 0) return code;

      // `planUpgrade` only emits exec for the two package-manager channels.
      if (channel !== "npm-global" && channel !== "bun-global") {
        console.error(`Unexpected package-manager upgrade plan for channel ${channel}.`);
        return 1;
      }

      // Record what the package manager actually installed, never what we asked
      // for: a manifest that claims an unverified version silently corrupts every
      // later upgrade comparison and version display.
      const method = channel === "npm-global" ? "npm" : "bun";
      const evidence = await ports.inspectPackageInstall(method);
      const observed = evidence ? normalizeRequestedVersion(evidence.version) : null;
      if (!observed) {
        console.error("Could not verify the upgraded Kunai version; install manifest not updated.");
        return 1;
      }

      await ports.writeInstallManifest({
        method: channel,
        activeVersion: observed,
        launcherPath: evidence?.launcherPath ?? binPath,
        downloadBaseUrl: dlBase,
      });
      if (observed !== latest) {
        console.log(`Installed ${observed} (resolved latest was ${latest}).`);
      }
      return 0;
    });
    if (result === null) {
      console.error("Package upgrade blocked: another launcher/manifest publication is active.");
      return 1;
    }
    return result;
  }

  // Binary channel: migrate flat installs, then use versioned native installer.
  if (channel === "binary" || plan.kind === "self-replace") {
    await migrateFlatInstall({ manifest, currentVersion: opts.currentVersion });
    const releaseMarker = (await ports.readAnalyticsConsented()) ? "update.marker" : undefined;
    const hideProgress = showInstallProgress(process.stdout, env);
    const result = await installLatest({
      intent: "upgrade",
      version: latest,
      dlBase,
      force: true,
      releaseMarker,
    }).finally(hideProgress);
    if (result.status === "installed") {
      console.log(`Kunai ${latest} is ready. Start it with: kunai`);
      // The update is done and reported. The caller exits right after this
      // returns, which would cut off the marker request, so give it the rest
      // of its short timeout. It never rejects.
      await result.releaseMarker;
      return 0;
    }
    if (result.status === "up-to-date") {
      console.log(`kunai is up to date (${opts.currentVersion}).`);
      return 0;
    }
    if (result.status === "superseded") {
      console.log(`Kunai ${result.activeVersion} is already active on disk.`);
      return 0;
    }
    if (result.status === "skipped") {
      console.error("Update skipped: another install is in progress.");
      return 1;
    }
    console.error(`Update failed: ${result.error}`);
    return 1;
  }

  // Unknown ownership: guidance only — never a second in-place installer.
  console.log(
    "Unknown install ownership. Reinstall with `kunai install`, or update via your package manager (`npm`/`bun`).",
  );
  return 0;
}
