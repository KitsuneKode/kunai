import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";

import {
  REPO_ROOT,
  INSTALL_PS1,
  PWSH_PATH,
  readInstallerManifest,
  impossibleProcessStartId,
  waitForPaths,
  pwshAvailable,
  describePwsh,
  DEFAULT_SHELL_ROOT,
  runInstallPs1,
  installPwshCommandShim,
  BOUNDED_DOWNLOAD_ENV,
  runInstallPs1Async,
  hostWindowsAsset,
} from "./helpers/install-pwsh-harness";
import {
  createInstallerSandbox,
  installCommandShim,
  profileOnlyInstallerEnv,
  seedActivationLock,
  seedLifecycleLock,
  withCommandPath,
  withReleaseFixture,
} from "./helpers/installer-script-harness";

afterAll(() => {
  rmSync(DEFAULT_SHELL_ROOT, { recursive: true, force: true });
});

describePwsh("install.ps1 lifecycle contract", () => {
  test("does not start a download while uninstall owns the lifecycle lock", async () => {
    const sandbox = createInstallerSandbox("install-ps1-lifecycle-lock");
    seedLifecycleLock(sandbox.dataDir, process.pid);
    try {
      await withReleaseFixture({}, async (baseUrl, evidence) => {
        const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
          ...sandbox.env,
          KUNAI_DL_BASE: baseUrl,
        });
        expect(result.status).not.toBe(0);
        expect(`${result.stderr}${result.stdout}`).toMatch(/lifecycle|uninstall/i);
        expect(evidence.requests).toEqual([]);
      });
    } finally {
      sandbox.cleanup();
    }
  });

  test("fails closed on a foreign-host lifecycle guard before download", async () => {
    const sandbox = createInstallerSandbox("install-ps1-lifecycle-foreign");
    const path = seedLifecycleLock(sandbox.dataDir, {
      pid: 2_147_483_646,
      hostname: " Another-Host.Example ",
      external: true,
    });
    try {
      await withReleaseFixture({}, async (baseUrl, evidence) => {
        const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
          ...sandbox.env,
          KUNAI_DL_BASE: baseUrl,
        });
        expect(result.status).not.toBe(0);
        expect(`${result.stderr}${result.stdout}`).toMatch(/lifecycle|uninstall/i);
        expect(evidence.requests).toEqual([]);
        expect(existsSync(path)).toBe(true);
      });
    } finally {
      sandbox.cleanup();
    }
  });

  test("reclaims a same-host lifecycle guard whose pid start identity was reused", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-lifecycle-reused-pid";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-lifecycle-reused");
    seedLifecycleLock(sandbox.dataDir, {
      pid: process.pid,
      processStartId: impossibleProcessStartId(),
      external: true,
    });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).toBe(0);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("gives an unchanged partial lifecycle guard bounded grace before recovery", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-lifecycle-partial";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-lifecycle-partial");
    mkdirSync(sandbox.dataDir, { recursive: true });
    writeFileSync(`${sandbox.dataDir}.lifecycle.lock`, "");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const startedAt = performance.now();
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).toBe(0);
          expect(performance.now() - startedAt).toBeGreaterThanOrEqual(400);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test.each(["../1.2.3", "1.2.3-beta", "01.2.3", "1.2"])(
    "rejects invalid version %s before creating directories",
    (version) => {
      const sandbox = createInstallerSandbox(
        `install-ps1-badver-${version.replace(/[^\w.-]/g, "_")}`,
      );
      try {
        const result = runInstallPs1(["-Yes", "-Version", version], sandbox.env);
        expect(result.status).not.toBe(0);
        expect(`${result.stderr}${result.stdout}`).toMatch(/invalid|version/i);
        expect(existsSync(sandbox.binDir)).toBe(false);
        expect(existsSync(sandbox.dataDir)).toBe(false);
        expect(existsSync(sandbox.configDir)).toBe(false);
        expect(existsSync(sandbox.cacheDir)).toBe(false);
      } finally {
        sandbox.cleanup();
      }
    },
  );

  test("retries 503 then succeeds", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-retry-payload";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-503");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: {
            body,
            failuresBeforeSuccess: 1,
            failureStatus: 503,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${digest}  ${asset}\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).toBe(0);
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("does not retry 404", async () => {
    const asset = hostWindowsAsset();
    const sandbox = createInstallerSandbox("install-ps1-404-noretry");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: {
            body: "gone",
            status: 404,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"0".repeat(64)}  ${asset}\n`,
          },
        },
        async (baseUrl, { requests }) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_RETRY_BASE_MS: "200",
          });
          expect(result.status).not.toBe(0);
          expect(requests.filter((path) => path.endsWith(asset))).toHaveLength(1);
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects oversized download via max bytes", async () => {
    const asset = hostWindowsAsset();
    const oversized = "x".repeat(4096);
    const sandbox = createInstallerSandbox("install-ps1-oversize");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: {
            body: oversized,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"a".repeat(64)}  ${asset}\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_MAX_BYTES: "1024",
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toMatch(/size|too large|max|Download failed/i);
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects stalled download and removes staging partials", async () => {
    const asset = hostWindowsAsset();
    const sandbox = createInstallerSandbox("install-ps1-stall");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: {
            body: "abcdefghijklmnopqrstuvwxyz",
            chunkDelayMs: 800,
            chunkSize: 1,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"b".repeat(64)}  ${asset}\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_STALL_MS: "500",
            KUNAI_DOWNLOAD_TOTAL_SECONDS: "5",
            KUNAI_DOWNLOAD_MAX_ATTEMPTS: "1",
          });
          expect(result.status).not.toBe(0);
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("preserves old launcher and manifest when a new install fails", async () => {
    const asset = hostWindowsAsset();
    const sandbox = createInstallerSandbox("install-ps1-preserve");
    mkdirSync(sandbox.binDir, { recursive: true });
    mkdirSync(sandbox.configDir, { recursive: true });
    mkdirSync(join(sandbox.dataDir, "versions", "1.0.0"), { recursive: true });
    const oldBinary = join(sandbox.dataDir, "versions", "1.0.0", "kunai.exe");
    const launcher = join(sandbox.binDir, "kunai.cmd");
    writeFileSync(oldBinary, "MZ-old-binary");
    writeFileSync(launcher, "MZ-old-launcher");
    const oldManifest = {
      schemaVersion: 1,
      method: "binary",
      activeVersion: "1.0.0",
      preferredChannel: "stable",
      launcherPath: launcher,
      versionedPath: oldBinary,
      managedPaths: [sandbox.dataDir, sandbox.cacheDir],
      downloadBaseUrl: "https://example.test/releases",
      installedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      artifactSha256: "c".repeat(64),
    };
    writeFileSync(
      join(sandbox.configDir, "install.json"),
      `${JSON.stringify(oldManifest, null, 2)}\n`,
    );
    const beforeManifest = readFileSync(join(sandbox.configDir, "install.json"), "utf8");
    const beforeLauncher = readFileSync(launcher);

    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body: "MZ-bad-payload" },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"d".repeat(64)}  ${asset}\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).not.toBe(0);
          expect(readFileSync(join(sandbox.configDir, "install.json"), "utf8")).toBe(
            beforeManifest,
          );
          expect(readFileSync(launcher)).toEqual(beforeLauncher);
          expect(existsSync(oldBinary)).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("different versions download concurrently and serialize launcher plus manifest activation", async () => {
    const asset = hostWindowsAsset();
    const versions = ["9.8.7", "9.8.8"] as const;
    const bodies = {
      "9.8.7": "MZ-version-9.8.7",
      "9.8.8": "MZ-version-9.8.8",
    } as const;
    const sandbox = createInstallerSandbox("install-ps1-activation-concurrency");
    const activationPath = seedActivationLock(sandbox.dataDir, { pid: process.pid });
    try {
      const routes = Object.fromEntries(
        versions.flatMap((version) => {
          const digest = createHash("sha256").update(bodies[version]).digest("hex");
          return [
            [`/download/v${version}/${asset}`, { body: bodies[version] }],
            [`/download/v${version}/SHA256SUMS`, { body: `${digest}  ${asset}\n` }],
          ];
        }),
      );
      await withReleaseFixture(routes, async (baseUrl) => {
        // See the Bash harness: the first installer to finish downloading holds
        // for the lock while its sibling downloads, and that gap must not
        // exhaust the installer's own lock timeout on a slow runner.
        const installs = versions.map((version) =>
          runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", version], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "60000",
          }),
        );
        await waitForPaths(
          versions.map((version) => join(sandbox.dataDir, "versions", version, "version.json")),
        );
        const launcherBeforeRelease = existsSync(join(sandbox.binDir, "kunai.cmd"));
        const manifestBeforeRelease = existsSync(join(sandbox.configDir, "install.json"));
        rmSync(activationPath, { force: true });

        const results = await Promise.all(installs);
        expect(results.map((result) => result.status)).toEqual([0, 0]);
        expect(launcherBeforeRelease).toBe(false);
        expect(manifestBeforeRelease).toBe(false);

        const manifest = readInstallerManifest(sandbox.configDir);
        expect(new Set<string>(versions).has(manifest.activeVersion)).toBe(true);
        if (!manifest.versionedPath) throw new Error("Binary manifest omitted versionedPath");
        expect(manifest.versionedPath).toBe(
          join(sandbox.dataDir, "versions", manifest.activeVersion, "kunai.exe"),
        );
        // The launcher is the ownership-bound wrapper, not a payload copy —
        // it names the active version inside the version store.
        expect(readFileSync(join(sandbox.binDir, "kunai.cmd"), "utf8")).toContain(
          `\\data\\versions\\${manifest.activeVersion}\\kunai.exe`,
        );
        expect(readFileSync(manifest.versionedPath)).toEqual(
          readFileSync(join(sandbox.dataDir, "versions", manifest.activeVersion, "kunai.exe")),
        );
        expect(existsSync(activationPath)).toBe(false);
      });
    } finally {
      sandbox.cleanup();
    }
  });

  test("reclaims a dead activation owner", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-stale-owner-reclaimed";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-activation-stale");
    const activationPath = seedActivationLock(sandbox.dataDir, { pid: 2_147_483_646 });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).toBe(0);
          expect(existsSync(activationPath)).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("elects its reclaim claim across lexical path aliases", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-relative-lock-path";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-activation-relative-path");
    const activationPath = seedActivationLock(sandbox.dataDir, { pid: 2_147_483_646 });
    const sandboxRoot = dirname(sandbox.dataDir);
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const env: NodeJS.ProcessEnv = {
            ...sandbox.env,
            KUNAI_DATA_DIR: basename(sandbox.dataDir),
            KUNAI_DL_BASE: baseUrl,
          };
          // The lexical-alias scenario needs a relative data dir, which a
          // dedicated profile only accepts when it names the derived dir.
          delete env.KUNAI_CONFIG_DIR;
          const result = await runInstallPs1Async(
            ["-Yes", "-SkipDeps", "-Version", "9.8.7"],
            env,
            sandboxRoot,
          );
          expect(result.status).toBe(0);
          expect(existsSync(activationPath)).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("does not elect an orphaned reclaim temp as an activation claim", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-orphan-reclaim-temp";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-orphan-reclaim-temp");
    const orphanPath = join(
      sandbox.dataDir,
      "locks",
      "activation.lock.reclaim.crashed-owner.tmp.orphan",
    );
    mkdirSync(join(sandbox.dataDir, "locks"), { recursive: true });
    writeFileSync(orphanPath, "{partial");
    const abandoned = new Date(Date.now() - 5_000);
    utimesSync(orphanPath, abandoned, abandoned);
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "60",
            KUNAI_ACTIVATION_LOCK_POLL_MS: "2",
          });
          expect(result.status).toBe(0);
          expect(existsSync(orphanPath)).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("timeout zero does not enter reclaim retry for a dead owner", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-zero-timeout-reclaim";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-zero-timeout-reclaim");
    const activationPath = seedActivationLock(sandbox.dataDir, {
      pid: 2_147_483_646,
      ownerId: "dead-owner-must-remain",
    });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const install = runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "0",
            KUNAI_ACTIVATION_LOCK_POLL_MS: "1",
          });
          await waitForPaths([join(sandbox.dataDir, "versions", "9.8.7", "version.json")]);
          const result = await install;
          expect(result.status).not.toBe(0);
          expect(JSON.parse(readFileSync(activationPath, "utf8")).ownerId).toBe(
            "dead-owner-must-remain",
          );
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("does not reclaim a foreign-host activation owner", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-foreign-owner";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-activation-foreign");
    const activationPath = seedActivationLock(sandbox.dataDir, {
      pid: 2_147_483_646,
      hostname: "another-host.example",
    });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "40",
            KUNAI_ACTIVATION_LOCK_POLL_MS: "0",
          });
          expect(result.status).not.toBe(0);
          expect(JSON.parse(readFileSync(activationPath, "utf8")).hostname).toBe(
            "another-host.example",
          );
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("reclaims schema-invalid activation metadata after the corrupt grace", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-corrupt-owner";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-activation-corrupt-schema");
    const activationPath = seedActivationLock(sandbox.dataDir, {
      pid: process.pid,
      schemaVersion: 2,
    });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_CORRUPT_GRACE_MS: "10",
            KUNAI_ACTIVATION_LOCK_POLL_MS: "2",
          });
          expect(result.status).toBe(0);
          expect(existsSync(activationPath)).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("bounds activation contention after completing the version download", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-activation-timeout";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-activation-timeout");
    const activationPath = seedActivationLock(sandbox.dataDir, { pid: process.pid });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "40",
            KUNAI_ACTIVATION_LOCK_POLL_MS: "5",
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toContain("Activation lock held");
          expect(existsSync(join(sandbox.dataDir, "versions", "9.8.7", "version.json"))).toBe(true);
          expect(existsSync(activationPath)).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("preserves the active install when a contended poll exceeds the lock budget", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-activation-real-deadline";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-activation-real-deadline");
    const activationPath = seedActivationLock(sandbox.dataDir, { pid: process.pid });
    const originalLock = readFileSync(activationPath, "utf8");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "40",
            // The protocol probe above observes the exact requested sleep.
            // This full install proves refusal and preserved activation state.
            KUNAI_ACTIVATION_LOCK_POLL_MS: "10000",
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toContain("Activation lock held");
          expect(readFileSync(activationPath, "utf8")).toBe(originalLock);
          expect(existsSync(join(sandbox.dataDir, "versions", "9.8.7", "version.json"))).toBe(true);
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
          expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("releases the activation lock when manifest publication fails", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-manifest-failure";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-activation-failure");
    const activationPath = seedActivationLock(sandbox.dataDir, { pid: 2_147_483_646 });
    // The account-wide layout resolves config under $APPDATA — that is where
    // the manifest commit must fail, so the file goes there.
    mkdirSync(join(sandbox.root, "appdata"), { recursive: true });
    writeFileSync(join(sandbox.root, "appdata", "kunai"), "not-a-directory");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const env: NodeJS.ProcessEnv = { ...sandbox.env, KUNAI_DL_BASE: baseUrl };
          // The publication failure relies on configDir being a plain file,
          // which profile validation refuses before the lock even exists.
          delete env.KUNAI_CONFIG_DIR;
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], env);
          expect(result.status).not.toBe(0);
          expect(existsSync(activationPath)).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  // A read-only config directory is what makes the manifest commit fail here.
  // Windows ignores POSIX mode bits and root bypasses them, so on either the
  // write succeeds and the test asserts a failure that never happened. Skip
  // where the precondition cannot hold rather than weaken the fixture.
  const canDenyWriteByMode = process.platform !== "win32" && (process.getuid?.() ?? 0) !== 0;
  const testPosixPwsh = canDenyWriteByMode ? test : test.skip;
  testPosixPwsh(
    "restores the previous launcher when manifest commit fails after replacement",
    async () => {
      const asset = hostWindowsAsset();
      const body = "MZ-replacement";
      const digest = createHash("sha256").update(body).digest("hex");
      const sandbox = createInstallerSandbox("install-ps1-activation-restore");
      mkdirSync(join(sandbox.dataDir, "versions", "1.0.0"), { recursive: true });
      mkdirSync(sandbox.binDir, { recursive: true });
      mkdirSync(sandbox.configDir, { recursive: true });
      const previousPath = join(sandbox.dataDir, "versions", "1.0.0", "kunai.exe");
      const launcher = join(sandbox.binDir, "kunai.cmd");
      writeFileSync(previousPath, "MZ-previous");
      writeFileSync(launcher, "MZ-previous");
      const manifestPath = join(sandbox.configDir, "install.json");
      const oldManifest = `${JSON.stringify(
        {
          schemaVersion: 1,
          method: "binary",
          activeVersion: "1.0.0",
          preferredChannel: "stable",
          launcherPath: launcher,
          versionedPath: previousPath,
          managedPaths: [sandbox.dataDir, sandbox.cacheDir],
          downloadBaseUrl: "https://example.test/releases",
          installedAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        null,
        2,
      )}\n`;
      writeFileSync(manifestPath, oldManifest);
      chmodSync(sandbox.configDir, 0o555);
      try {
        await withReleaseFixture(
          {
            [`/download/v2.0.0/${asset}`]: { body },
            "/download/v2.0.0/SHA256SUMS": { body: `${digest}  ${asset}\n` },
          },
          async (baseUrl) => {
            const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "2.0.0"], {
              ...sandbox.env,
              KUNAI_DL_BASE: baseUrl,
            });
            expect(result.status).not.toBe(0);
            expect(readFileSync(launcher, "utf8")).toBe("MZ-previous");
            expect(readFileSync(manifestPath, "utf8")).toBe(oldManifest);
            expect(existsSync(join(sandbox.dataDir, "locks", "activation.lock"))).toBe(false);
          },
        );
      } finally {
        chmodSync(sandbox.configDir, 0o755);
        sandbox.cleanup();
      }
    },
  );
});

const describeWindows = process.platform === "win32" && pwshAvailable() ? describe : describe.skip;

describeWindows("install.ps1 PATH diagnostics", () => {
  test("reports a stale npm shim as the PATH winner without removing it", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-fixture-payload";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-stale-npm");
    const npmBinDir = join(sandbox.root, "npm");
    const npmShimPath = join(npmBinDir, "kunai.cmd");
    const nativePath = join(sandbox.binDir, "kunai.cmd");
    mkdirSync(npmBinDir);
    installCommandShim(npmBinDir, "kunai");

    const env = withCommandPath(sandbox.env, npmBinDir);

    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${digest}  ${asset}\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...env,
            KUNAI_DL_BASE: baseUrl,
          });

          expect(result.status).toBe(0);
          expect(existsSync(npmShimPath)).toBe(true);
          // GitHub's Windows runner exposes the temp root as RUNNER~1 while
          // .NET's directory enumeration expands it to runneradmin. Both name
          // the same file, so compare against the canonical on-disk spelling.
          expect(result.stdout).toContain(`PATH winner: ${realpathSync.native(npmShimPath)}`);
          expect(result.stdout).toContain(`Planned native path: ${nativePath}`);
          expect(result.stdout).toContain("Another kunai comes earlier on your PATH");
          expect(result.stdout).toContain("npm uninstall -g @kitsunekode/kunai");
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });
});

describeWindows("install.ps1 native startup", () => {
  test("rejects a checksummed payload the Windows loader cannot run", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-invalid-executable";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-loader-rejection");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(
            ["-Yes", "-SkipDeps", "-Version", "9.8.7"],
            { ...sandbox.env, KUNAI_DL_BASE: baseUrl },
            undefined,
            "native",
          );
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain("Kunai startup check failed");
          expect(result.stdout).not.toContain("Installed kunai");
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
          expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(false);
          expect(existsSync(join(sandbox.dataDir, "versions", "9.8.7", "kunai.exe"))).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });
});

// `-SkipDeps`: without it these runs download yt-dlp from GitHub on Windows.
describePwsh("install.ps1 package activeVersion", () => {
  test("fails on npm exit 17 without printing Done or writing a manifest", () => {
    const sandbox = createInstallerSandbox("install-ps1-npm-failure");
    try {
      const shimDir = join(sandbox.root, "shims");
      mkdirSync(shimDir, { recursive: true });
      installCommandShim(shimDir, "node");
      installPwshCommandShim(shimDir, "npm", {
        unix: "#!/bin/sh\nexit 17\n",
        windows: "@echo off\r\nexit /b 17\r\n",
      });

      const env = withCommandPath(sandbox.env, shimDir);
      // npm/bun install account-wide and are refused under a dedicated
      // profile; these fixtures pin the account-wide layout.
      delete env.KUNAI_CONFIG_DIR;
      const result = runInstallPs1(
        ["-SkipDeps", "-Method", "npm", "-Yes", "-Version", "4.5.6"],
        env,
      );

      expect(result.status).not.toBe(0);
      expect(`${result.stderr}${result.stdout}`).toContain("exit code 17");
      expect(result.stdout).not.toMatch(/^Done\.$/m);
      expect(existsSync(join(sandbox.root, "appdata", "kunai", "install.json"))).toBe(false);
      expect(existsSync(join(sandbox.dataDir, "locks", "activation.lock"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("npm method ignores a stale PATH kunai and records npm-owned metadata", () => {
    const sandbox = createInstallerSandbox("install-ps1-npm-version");
    try {
      const shimDir = join(sandbox.root, "shims");
      const npmRoot = join(sandbox.root, "npm-root");
      const npmPrefix = join(sandbox.root, "npm-prefix");
      mkdirSync(shimDir, { recursive: true });
      mkdirSync(npmPrefix, { recursive: true });
      mkdirSync(join(npmRoot, "@kitsunekode", "kunai"), { recursive: true });
      writeFileSync(
        join(npmRoot, "@kitsunekode", "kunai", "package.json"),
        JSON.stringify({ name: "@kitsunekode/kunai", version: "4.5.6" }),
      );
      installCommandShim(shimDir, "node");
      installPwshCommandShim(shimDir, "npm", {
        unix:
          '#!/bin/sh\nif [ "$1" = "root" ]; then printf "%s\\n" "$KUNAI_NPM_ROOT"; ' +
          'elif [ "$1" = "prefix" ]; then printf "%s\\n" "$KUNAI_NPM_PREFIX"; fi\nexit 0\n',
        windows:
          '@echo off\r\nif "%1"=="root" echo %KUNAI_NPM_ROOT%\r\n' +
          'if "%1"=="prefix" echo %KUNAI_NPM_PREFIX%\r\nexit /b 0\r\n',
      });
      installPwshCommandShim(shimDir, "kunai", {
        unix: '#!/bin/sh\necho "kunai 1.0.0 (stale-path-winner)"\n',
        windows: "@echo off\r\necho kunai 1.0.0 (stale-path-winner)\r\n",
      });

      const env = withCommandPath(sandbox.env, shimDir);
      env.KUNAI_NPM_ROOT = npmRoot;
      env.KUNAI_NPM_PREFIX = npmPrefix;
      delete env.KUNAI_CONFIG_DIR;

      const result = runInstallPs1(["-SkipDeps", "-Method", "npm", "-Yes"], env);
      expect(result.status).toBe(0);
      const manifest = readInstallerManifest(join(sandbox.root, "appdata", "kunai"));
      expect(manifest.method).toBe("npm-global");
      expect(manifest.activeVersion).toBe("4.5.6");
      expect(manifest.activeVersion).not.toBe("latest");
      // An absolute npm-owned shim path, never the bare command name.
      expect(manifest.launcherPath).toBe(join(npmPrefix, "kunai.cmd"));
    } finally {
      sandbox.cleanup();
    }
  });

  test.each(["npm", "bun"] as const)(
    "%s method pins explicit argv and records the observed matching version",
    (method) => {
      const sandbox = createInstallerSandbox(`install-ps1-${method}-explicit`);
      try {
        const shimDir = join(sandbox.root, "shims");
        const argvLog = join(sandbox.root, `${method}-argv.txt`);
        const npmRoot = join(sandbox.root, "npm-root");
        const npmPrefix = join(sandbox.root, "npm-prefix");
        const bunRoot = join(sandbox.root, "bun-root");
        mkdirSync(shimDir, { recursive: true });
        mkdirSync(npmPrefix, { recursive: true });
        if (method === "npm") {
          installCommandShim(shimDir, "node");
          mkdirSync(join(npmRoot, "@kitsunekode", "kunai"), { recursive: true });
          writeFileSync(
            join(npmRoot, "@kitsunekode", "kunai", "package.json"),
            JSON.stringify({ name: "@kitsunekode/kunai", version: "4.5.6" }),
          );
          installPwshCommandShim(shimDir, "npm", {
            unix:
              '#!/bin/sh\nif [ "$1" = "root" ]; then printf "%s\\n" "$KUNAI_NPM_ROOT"; ' +
              'elif [ "$1" = "prefix" ]; then printf "%s\\n" "$KUNAI_NPM_PREFIX"; ' +
              'else printf "%s\\n" "$*" > "$KUNAI_ARGV_LOG"; fi\nexit 0\n',
            windows:
              '@echo off\r\nif "%1"=="root" (echo %KUNAI_NPM_ROOT%) ' +
              'else if "%1"=="prefix" (echo %KUNAI_NPM_PREFIX%) ' +
              'else (echo %* > "%KUNAI_ARGV_LOG%")\r\nexit /b 0\r\n',
          });
        } else {
          mkdirSync(join(bunRoot, "install", "global", "node_modules", "@kitsunekode", "kunai"), {
            recursive: true,
          });
          writeFileSync(
            join(
              bunRoot,
              "install",
              "global",
              "node_modules",
              "@kitsunekode",
              "kunai",
              "package.json",
            ),
            JSON.stringify({ name: "@kitsunekode/kunai", version: "4.5.6" }),
          );
          installPwshCommandShim(shimDir, "bun", {
            unix: '#!/bin/sh\nprintf "%s\\n" "$*" > "$KUNAI_ARGV_LOG"\nexit 0\n',
            windows: '@echo off\r\necho %* > "%KUNAI_ARGV_LOG%"\r\nexit /b 0\r\n',
          });
        }

        const env = withCommandPath(
          {
            ...sandbox.env,
            KUNAI_ARGV_LOG: argvLog,
            KUNAI_NPM_ROOT: npmRoot,
            KUNAI_NPM_PREFIX: npmPrefix,
            BUN_INSTALL: bunRoot,
            // BUN_INSTALL_BIN outranks BUN_INSTALL by design (matching
            // install.sh and run-install.ts), so an ambient value — the Bun
            // Docker images set it to /usr/local/bin — would silently win over
            // this sandbox. Clear it so the precedence chain is what we assert.
            BUN_INSTALL_BIN: undefined,
          },
          shimDir,
        );

        delete env.KUNAI_CONFIG_DIR;
        const result = runInstallPs1(
          ["-SkipDeps", "-Method", method, "-Yes", "-Version", "4.5.6"],
          env,
        );
        expect(result.status).toBe(0);
        expect(readFileSync(argvLog, "utf8").trim()).toBe(`install -g @kitsunekode/kunai@4.5.6`);
        const manifest = readInstallerManifest(join(sandbox.root, "appdata", "kunai"));
        expect(manifest.activeVersion).toBe("4.5.6");
        // Each channel records its own owner's absolute launcher, not "kunai".
        expect(manifest.launcherPath).toBe(
          method === "npm" ? join(npmPrefix, "kunai.cmd") : join(bunRoot, "bin", "kunai.exe"),
        );
      } finally {
        sandbox.cleanup();
      }
    },
  );
});

if (!pwshAvailable()) {
}

/**
 * Windows parity for the optional-dependency consent rules. install.ps1 had the
 * same shape as the bash flow: a prompt defaulting to yes, `-Yes` treated as
 * consent for everything, and `--accept-package-agreements
 * --accept-source-agreements` accepting a third party's licence terms on the
 * user's behalf.
 */
describePwsh("install.ps1 optional dependency consent", () => {
  function evalInstallPs1(body: string, testCmd: string): string {
    const script = [
      `$src = Get-Content -Raw ${JSON.stringify(INSTALL_PS1)}`,
      'function Write-Info { param($m) Write-Host "> $m" }',
      'function Write-Warn { param($m) Write-Host "! $m" }',
      'function Invoke-OptionalStep { param($d,$a) Write-Host "[RAN] $d" }',
      testCmd,
      "foreach ($fn in 'Get-PackageInstallCommand','Request-OptionalInstall') {",
      '  Invoke-Expression ([regex]::Match($src, "(?ms)^function $fn \\{.*?^\\}").Value)',
      "}",
      body,
    ].join("\n");
    const result = spawnSync("pwsh", ["-NoProfile", "-Command", script], { encoding: "utf8" });
    expect(result.stderr, result.stderr).not.toContain("ParserError");
    return `${result.stdout}${result.stderr}`;
  }

  /**
   * One pwsh process for the whole mapping table. Five separate spawns were
   * flaky under a loaded suite -- pwsh start-up dominates, and a starved one
   * returned empty output -- and the table is what is being asserted, not the
   * process boundary.
   */
  test("each Windows package manager maps to its own install command", () => {
    const probe = [
      "foreach ($mgr in 'winget','scoop','choco') {",
      "  Invoke-Expression \"function Test-Cmd { param(`$n) return `$n -eq '$mgr' }\"",
      "  foreach ($pkg in 'mpv','yt-dlp','curl') {",
      '    Write-Output "$mgr|$pkg|$(Get-PackageInstallCommand $pkg)"',
      "  }",
      "}",
      "function Test-Cmd { param($n) return $false }",
      "Write-Output \"none|mpv|$(Get-PackageInstallCommand 'mpv')\"",
    ].join("\n");

    const rows = evalInstallPs1(probe, "function Test-Cmd { param($n) return $false }")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.includes("|"));
    const table = Object.fromEntries(
      rows.map((row) => {
        const [manager, pkg, ...rest] = row.split("|");
        return [`${manager}/${pkg}`, rest.join("|")];
      }),
    );

    // The winget ids are load-bearing: mpv.net ships mpvnet.exe, which Kunai
    // cannot drive over mpv's IPC socket.
    expect(table["winget/mpv"]).toBe("winget install --id mpv-player.mpv-CI.MSVC -e");
    expect(table["winget/curl"]).toBe("winget install --id cURL.cURL -e");
    expect(table["winget/yt-dlp"]).toBe("winget install --id yt-dlp.yt-dlp -e");
    expect(table["scoop/mpv"]).toBe("scoop install mpv");
    expect(table["choco/mpv"]).toBe("choco install mpv");
    // No recognised manager must yield no command, so the caller falls through
    // to the manual guidance rather than inventing one.
    expect(table["none/mpv"]).toBe("");
  });

  test("no command auto-accepts a package or source agreement", () => {
    for (const pkg of ["mpv", "yt-dlp", "curl"]) {
      const command = evalInstallPs1(
        `Get-PackageInstallCommand ${JSON.stringify(pkg)}`,
        "function Test-Cmd { param($n) return $n -eq 'winget' }",
      );
      expect(command).not.toContain("--accept-package-agreements");
      expect(command).not.toContain("--accept-source-agreements");
    }
    // Chocolatey used to ship `choco install … -y`, which is the same
    // unattended-confirm shape the winget --accept flags had.
    for (const pkg of ["mpv", "yt-dlp", "curl"]) {
      const command = evalInstallPs1(
        `Get-PackageInstallCommand ${JSON.stringify(pkg)}`,
        "function Test-Cmd { param($n) return $n -eq 'choco' }",
      );
      expect(command.trim()).toBe(`choco install ${pkg}`);
      expect(command).not.toMatch(/(^|\s)-y(\s|$)/);
    }
  });

  test("-Yes prints the command instead of installing", () => {
    const output = evalInstallPs1(
      "$Yes = $true; $DryRun = $false; Request-OptionalInstall @('mpv','yt-dlp')",
      "function Test-Cmd { param($n) return $n -eq 'winget' }",
    );
    // -Yes is consent to install Kunai, not to accept a third party's terms.
    expect(output).not.toContain("[RAN]");
    expect(output).toContain("winget install --id mpv-player.mpv-CI.MSVC -e");
    expect(output).toContain("winget install --id yt-dlp.yt-dlp -e");
    expect(output).not.toMatch(/winget install yt-dlp(?:\s|$)/);
    expect(output).not.toContain("This will run");
    expect(output).toContain("Run this to install them:");
  });

  /**
   * The no-console case is a privilege decision, not a UX one: answering "yes"
   * for an absent human is how `irm … | iex` in CI used to acquire system
   * packages unattended. Redirected input takes the same path as `-Yes` —
   * report what is missing, never install it.
   */
  /**
   * curl-impersonate is not a substitute for an HTTP/2 `curl.exe`, and the
   * installer must not treat it as one.
   *
   * They are different binaries: the release archive ships
   * `curl-impersonate.exe` plus `curl_*.bat` wrappers and no `curl.exe` at all,
   * and only the provider clients resolve those, through `resolveCurlCandidate`.
   * The HLS relay (`apps/cli/src/infra/player/hls-relay.ts`) spawns the literal
   * `curl` from PATH. Skipping this prompt whenever an impersonate build was
   * found hid the one remedy for that, on precisely the hosts that need it —
   * every stock Windows box, since the System32 build is Schannel with no
   * nghttp2.
   */
  test("still offers the HTTP/2 curl upgrade after curl-impersonate installs", () => {
    const script = [
      `$src = Get-Content -Raw ${JSON.stringify(INSTALL_PS1)}`,
      'function Write-Info { param($m) Write-Host "> $m" }',
      'function Write-Warn { param($m) Write-Host "! $m" }',
      "$OnWindows = $true",
      "$SkipDeps = $false",
      // Everything the impersonate path can report as success, at once: it was
      // just installed *and* it is discoverable on PATH.
      "function Install-PortableYtDlp { return $true }",
      "function Install-PortableCurlImpersonate { return $true }",
      "function Test-CurlImpersonatePresent { return $true }",
      // mpv and yt-dlp present; curl present but not answering --version, which
      // is the same branch the Schannel build reaches by reporting no HTTP2.
      "function Test-Cmd { param($n) return $true }",
      "function Request-OptionalInstall { param($m) Write-Host \"[ASKED] $($m -join ',')\" }",
      'Invoke-Expression ([regex]::Match($src, "(?ms)^function Install-OptionalDeps \\{.*?^\\}").Value)',
      "Install-OptionalDeps",
    ].join("\n");
    const result = spawnSync("pwsh", ["-NoProfile", "-Command", script], { encoding: "utf8" });
    expect(result.stderr, result.stderr).not.toContain("ParserError");
    const output = `${result.stdout}${result.stderr}`;

    expect(output).toContain("The curl on PATH has no HTTP/2 support");
    expect(output).toContain("[ASKED] curl");
    // And it says why, so the prompt does not read as the installer forgetting
    // the curl-impersonate it dropped two lines earlier.
    expect(output).toContain("curl-impersonate covers Cloudflare, not HTTP/2");
    // yt-dlp was handled by the portable helper, so it must not also be asked for.
    expect(output).not.toContain("yt-dlp is not installed");
  });

  test("no console reports the command instead of installing", () => {
    const output = evalInstallPs1(
      "$Yes = $false; $DryRun = $false; Request-OptionalInstall @('mpv')",
      "function Test-Cmd { param($n) return $n -eq 'winget' }",
    );
    expect(output).not.toContain("[RAN]");
    expect(output).toContain("winget install --id mpv-player.mpv-CI.MSVC -e");
    expect(output).not.toContain("This will run");
    expect(output).toContain("Run this to install them:");
    expect(output.split("winget install --id mpv-player.mpv-CI.MSVC -e").length - 1).toBe(1);
  });

  test("an unrecognised host still gets manual guidance", () => {
    const output = evalInstallPs1(
      "$Yes = $false; $DryRun = $false; Request-OptionalInstall @('mpv')",
      "function Test-Cmd { param($n) return $false }",
    );
    expect(output).toContain("No supported package manager found");
    expect(output).toContain("https://mpv.io/installation/");
    expect(output).not.toContain("[RAN]");
  });
});

/**
 * Both PowerShell parameter spellings: a `param()` block inside the body, and
 * the inline `function Name([string]$Dir) {` form the smaller helpers use.
 */
function extractPs1Function(source: string, name: string): string {
  const match = new RegExp(`^function ${name}(?:\\([^)]*\\))? \\{[\\s\\S]*?^\\}`, "m").exec(source);
  if (!match) throw new Error(`could not extract function ${name} from install.ps1`);
  return match[0];
}

/**
 * Script-scope constants the extracted functions close over. Lifted from
 * install.ps1 for the same reason the functions are: a probe that restates the
 * value tests its own copy, and the shipped one is free to drift.
 */
function extractPs1Assignment(source: string, name: string): string {
  const match = new RegExp(`^\\$${name} = .*$`, "m").exec(source);
  if (!match) throw new Error(`could not extract $${name} from install.ps1`);
  return match[0];
}

function commandSourceDir(command: string): string {
  const result = spawnSync(
    "pwsh",
    ["-NoProfile", "-Command", `(Get-Command ${command} -ErrorAction Stop).Source`],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(`${command} not found: ${result.stderr || result.stdout}`);
  }
  return dirname(result.stdout.trim());
}

/**
 * PATH is the shim directory plus pwsh and tar, nothing else. A developer
 * machine with yt-dlp already installed would otherwise skip the portable
 * download the way production does, and this suite would never hit GitHub.
 */
function isolatedHelperEnv(sandbox: ReturnType<typeof createInstallerSandbox>): NodeJS.ProcessEnv {
  installCommandShim(sandbox.root, "winget");
  const env: NodeJS.ProcessEnv = { ...sandbox.env };
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === "path") delete env[key];
  }
  const pathKey = process.platform === "win32" ? "Path" : "PATH";
  env[pathKey] = [sandbox.root, commandSourceDir("pwsh"), commandSourceDir("tar")].join(delimiter);
  return env;
}

/** Same `./curl_chrome*.bat` layout the v2.2.1 Windows tarball actually ships. */
function createCurlImpersonateArchive(workDir: string): {
  bytes: Uint8Array;
  sha256: string;
  asset: string;
} {
  const payloadDir = join(workDir, "curl-payload");
  mkdirSync(payloadDir, { recursive: true });
  writeFileSync(join(payloadDir, "curl_chrome146.bat"), "@echo off\r\nrem fixture\r\n");
  writeFileSync(join(payloadDir, "curl-impersonate.exe"), "MZ-curl-impersonate-fixture\n");
  const asset = "curl-impersonate-v2.2.1.x86_64-win32.tar.gz";
  const archivePath = join(workDir, asset);
  const packed = spawnSync("tar", ["-czf", archivePath, "-C", payloadDir, "."], {
    encoding: "utf8",
  });
  if (packed.status !== 0) {
    throw new Error(`tar -czf failed: ${packed.stderr || packed.stdout}`);
  }
  const bytes = new Uint8Array(readFileSync(archivePath));
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), asset };
}

/**
 * Extract the portable-helper installers and the download stack they call, then
 * run them against a local fixture. Must be async: spawnSync deadlocks
 * Bun.serve the same way the binary-install fixtures do.
 */
async function runPortableHelperProbe(
  env: NodeJS.ProcessEnv,
  body: string,
): Promise<{ status: number; stdout: string; stderr: string }> {
  const source = readFileSync(INSTALL_PS1, "utf8");
  const functions = [
    "Format-ByteSize",
    "Write-DownloadProgress",
    "Clear-DownloadProgress",
    "Invoke-BoundedDownload",
    "Write-Utf8File",
    "Get-YtdlpReleaseAsset",
    "Get-HelperChecksumEntry",
    "Test-ManagedFileDigest",
    "Test-ManagedSourceDigest",
    "Get-CurlImpersonateWindowsSpec",
    "Test-CurlImpersonatePresent",
    "Find-CurlImpersonateWrapperDir",
    "Get-PackageInstallCommand",
    "Register-HelperPath",
    "Install-PortableYtDlp",
    "Install-PortableCurlImpersonate",
  ].map((name) => extractPs1Function(source, name));

  const dataDir = env.KUNAI_DATA_DIR;
  if (!dataDir) throw new Error("KUNAI_DATA_DIR required for portable helper probe");
  mkdirSync(dataDir, { recursive: true });
  const probePath = join(dataDir, "portable-helper-probe.ps1");
  writeFileSync(
    probePath,
    [
      "Add-Type -AssemblyName System.Net.Http",
      "$ErrorActionPreference = 'Stop'",
      "$OnWindows = if ($null -eq $IsWindows) { $true } else { $IsWindows }",
      "$DryRun = $false",
      "$SkipPathUpdate = $true",
      "$Yes = $true",
      "$DataDir = $env:KUNAI_DATA_DIR",
      "$CacheDir = $env:KUNAI_CACHE_DIR",
      "$YtdlpReleaseBase = $env:KUNAI_YTDLP_RELEASE_BASE.TrimEnd('/')",
      "$CurlImpersonateVersion = if ($env:KUNAI_CURL_IMPERSONATE_VERSION) { $env:KUNAI_CURL_IMPERSONATE_VERSION } else { 'v2.2.1' }",
      "$CurlImpersonateWin64Digest = if ($env:KUNAI_CURL_IMPERSONATE_SHA256) { $env:KUNAI_CURL_IMPERSONATE_SHA256.ToLowerInvariant() } else { 'f7faa8c42b63b4a96245429e46956e11ae7d7076d60f65768c0018d3bb18d7e5' }",
      "$DownloadConnectTimeoutSec = if ($env:KUNAI_DOWNLOAD_CONNECT_TIMEOUT) { [int]$env:KUNAI_DOWNLOAD_CONNECT_TIMEOUT } else { 15 }",
      "$DownloadTotalSeconds = if ($env:KUNAI_DOWNLOAD_TOTAL_SECONDS) { [int]$env:KUNAI_DOWNLOAD_TOTAL_SECONDS } else { 8 }",
      "$DownloadStallMs = if ($env:KUNAI_DOWNLOAD_STALL_MS) { [int]$env:KUNAI_DOWNLOAD_STALL_MS } else { 30000 }",
      "$DownloadMaxBytes = if ($env:KUNAI_DOWNLOAD_MAX_BYTES) { [long]$env:KUNAI_DOWNLOAD_MAX_BYTES } else { 268435456 }",
      "$DownloadArchiveMaxBytes = if ($env:KUNAI_DOWNLOAD_ARCHIVE_MAX_BYTES) { [long]$env:KUNAI_DOWNLOAD_ARCHIVE_MAX_BYTES } else { 67108864 }",
      "$DownloadChecksumMaxBytes = if ($env:KUNAI_DOWNLOAD_CHECKSUM_MAX_BYTES) { [long]$env:KUNAI_DOWNLOAD_CHECKSUM_MAX_BYTES } else { 1048576 }",
      "$DownloadMaxAttempts = if ($env:KUNAI_DOWNLOAD_MAX_ATTEMPTS) { [int]$env:KUNAI_DOWNLOAD_MAX_ATTEMPTS } else { 2 }",
      "$DownloadProgressMinBytes = if ($env:KUNAI_DOWNLOAD_PROGRESS_MIN_BYTES) { [long]$env:KUNAI_DOWNLOAD_PROGRESS_MIN_BYTES } else { 1048576 }",
      "$DownloadRetryBaseMs = if ($env:KUNAI_DOWNLOAD_RETRY_BASE_MS) { [int]$env:KUNAI_DOWNLOAD_RETRY_BASE_MS } else { 50 }",
      "$script:LastDownloadHttpStatus = $null",
      'function Write-Info($m) { Write-Host "-> $m" }',
      'function Write-Warn($m) { Write-Host "! $m" }',
      // The fixture owns yt-dlp state. Never let a host installation turn a
      // download/repair assertion into an accidental already-present branch.
      "function Test-Cmd($name) { if ($name -eq 'yt-dlp') { return $false }; [bool](Get-Command $name -ErrorAction SilentlyContinue) }",
      "function Test-RetryableHttpStatus([int]$Status) { return ($Status -eq 408 -or $Status -eq 429 -or $Status -ge 500) }",
      "function Get-WindowsArch { return 'x64' }",
      // Stands in for the -SkipPathUpdate branch of the real Add-UserPath: it
      // announces and returns without touching PATH, so the extracted
      // Register-HelperPath is the only thing writing $env:Path here.
      'function Add-UserPath([string]$Dir) { Write-Info "Skipping persistent User PATH update for $Dir." }',
      extractPs1Assignment(source, "CurlImpersonateWrapperPattern"),
      ...functions,
      body,
    ].join("\n"),
  );

  const proc = Bun.spawn([PWSH_PATH, "-NoProfile", "-File", probePath], {
    env: { ...BOUNDED_DOWNLOAD_ENV, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, status] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { status, stdout, stderr };
}

/**
 * Portable Windows helpers: yt-dlp.exe and curl-impersonate are fetched from
 * GitHub into Kunai's data dir so `irm … | iex` does not depend on winget
 * confirming a third-party licence (and so curl-impersonate, which has no
 * Windows package, actually gets installed).
 */
describePwsh("install.ps1 portable Windows helpers", () => {
  function extractFn(name: string): string {
    return `Invoke-Expression ([regex]::Match($src, "(?ms)^function ${name} \\{.*?^\\}").Value)`;
  }

  function evalHelperFns(body: string): string {
    const script = [
      `$src = Get-Content -Raw ${JSON.stringify(INSTALL_PS1)}`,
      'function Write-Info { param($m) Write-Host "> $m" }',
      'function Write-Warn { param($m) Write-Host "! $m" }',
      "$CurlImpersonateVersion = 'v2.2.1'",
      "$CurlImpersonateWin64Digest = 'f7faa8c42b63b4a96245429e46956e11ae7d7076d60f65768c0018d3bb18d7e5'",
      // Read out of install.ps1, not restated: this is the rule under test in
      // the wrapper-family cases below.
      `Invoke-Expression ([regex]::Match($src, '(?m)^\\$CurlImpersonateWrapperPattern = .*$').Value)`,
      extractFn("Get-YtdlpReleaseAsset"),
      extractFn("Get-HelperChecksumEntry"),
      extractFn("Get-CurlImpersonateWindowsSpec"),
      extractFn("Test-CurlImpersonatePresent"),
      extractFn("Find-CurlImpersonateWrapperDir"),
      body,
    ].join("\n");
    const result = spawnSync("pwsh", ["-NoProfile", "-Command", script], {
      encoding: "utf8",
    });
    expect(result.stderr, result.stderr).not.toContain("ParserError");
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
    return `${result.stdout}${result.stderr}`;
  }

  test("picks the official yt-dlp asset for x64 and arm64", () => {
    const output = evalHelperFns(
      [
        "Write-Output (Get-YtdlpReleaseAsset -Arch x64)",
        "Write-Output (Get-YtdlpReleaseAsset -Arch arm64)",
      ].join("; "),
    );
    const lines = output
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    expect(lines).toContain("yt-dlp.exe");
    expect(lines).toContain("yt-dlp_arm64.exe");
  });

  test("curl-impersonate Windows spec is x64-only and matches the CI pin", () => {
    const output = evalHelperFns(`
      $spec = Get-CurlImpersonateWindowsSpec -Arch x64
      Write-Output $spec.Version
      Write-Output $spec.Asset
      Write-Output $spec.Url
      Write-Output $spec.Sha256
      $arm = Get-CurlImpersonateWindowsSpec -Arch arm64
      if ($null -eq $arm) { Write-Output 'arm64-none' }
    `);
    expect(output).toContain("v2.2.1");
    expect(output).toContain("curl-impersonate-v2.2.1.x86_64-win32.tar.gz");
    expect(output).toContain(
      "https://github.com/lexiforest/curl-impersonate/releases/download/v2.2.1/curl-impersonate-v2.2.1.x86_64-win32.tar.gz",
    );
    expect(output).toContain("f7faa8c42b63b4a96245429e46956e11ae7d7076d60f65768c0018d3bb18d7e5");
    expect(output).toContain("arm64-none");
  });

  test("helper checksums accept GNU coreutils spacing and a binary-mode star", () => {
    const dir = mkdtempSync(join(tmpdir(), "kunai-ytdlp-sums-"));
    try {
      const sums = join(dir, "SHA2-256SUMS");
      const digest = "a".repeat(64);
      writeFileSync(sums, `${digest}  yt-dlp.exe\n${digest} *yt-dlp_arm64.exe\n`);
      const output = evalHelperFns(`
        Write-Output (Get-HelperChecksumEntry ${JSON.stringify(sums)} 'yt-dlp.exe')
        Write-Output (Get-HelperChecksumEntry ${JSON.stringify(sums)} 'yt-dlp_arm64.exe')
      `);
      const lines = output
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      expect(lines.filter((line) => line === digest)).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("discovers the .bat wrappers the Windows curl-impersonate release ships", () => {
    const dir = mkdtempSync(join(tmpdir(), "kunai-curl-impersonate-"));
    try {
      writeFileSync(join(dir, "curl_chrome150.bat"), "@echo off\r\n");
      writeFileSync(join(dir, "curl-impersonate.exe"), "MZ");
      const output = evalHelperFns(`
        $env:Path = ${JSON.stringify(dir)}
        if (Test-CurlImpersonatePresent) { Write-Output 'present' } else { Write-Output 'missing' }
        Write-Output (Find-CurlImpersonateWrapperDir ${JSON.stringify(dir)})
      `);
      expect(output).toContain("present");
      const reported = output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0 && line !== "present");
      expect(reported, output).toBeDefined();
      // PowerShell's Directory.FullName and Node's mkdtemp do not share a
      // spelling. Windows GitHub runners expand RUNNER~1 to runneradmin;
      // macOS realpath rewrites /var to /private/var while pwsh keeps /var.
      // Compare the resolved inode, not the string the helper printed.
      expect(realpathSync.native(reported!)).toBe(realpathSync.native(dir));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /**
   * The installer's notion of "an impersonate build is already here" has to be
   * the resolver's, or the two disagree in both directions: a mobile-only
   * directory reads as done while `resolveCurlCandidate` falls back to plain
   * curl, and a firefox-only directory reads as empty and gets a redundant
   * download over a working install. `curl_chrome131_android.bat`,
   * `curl_safari260_ios.bat` and `curl_tor145.bat` all ship in the real v2.2.1
   * archive, and `parseWrapper` rejects every one of them.
   */
  test("counts only the desktop wrappers the provider resolver would select", () => {
    const cases = [
      { file: "curl_chrome146.bat", expected: "present" },
      { file: "curl_firefox147.bat", expected: "present" },
      { file: "curl_safari260.bat", expected: "present" },
      { file: "curl_edge101.bat", expected: "present" },
      { file: "curl_chrome133a.bat", expected: "present" },
      { file: "curl_chrome131_android.bat", expected: "missing" },
      { file: "curl_safari260_ios.bat", expected: "missing" },
      { file: "curl_tor145.bat", expected: "missing" },
    ] as const;

    for (const { file, expected } of cases) {
      const dir = mkdtempSync(join(tmpdir(), "kunai-wrapper-family-"));
      try {
        writeFileSync(join(dir, file), "@echo off\r\n");
        writeFileSync(join(dir, "curl-impersonate.exe"), "MZ\n");
        const output = evalHelperFns(`
          $env:Path = ${JSON.stringify(dir)}
          if (Test-CurlImpersonatePresent) { Write-Output 'present' } else { Write-Output 'missing' }
        `);
        expect(output, `${file} should read as ${expected}`).toContain(expected);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  test("plain curl.exe is not an impersonate build", () => {
    const dir = mkdtempSync(join(tmpdir(), "kunai-plain-curl-"));
    try {
      writeFileSync(join(dir, "curl.exe"), "MZ");
      const output = evalHelperFns(`
        $env:Path = ${JSON.stringify(dir)}
        if (Test-CurlImpersonatePresent) { Write-Output 'present' } else { Write-Output 'missing' }
      `);
      expect(output).toContain("missing");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("downloads verified yt-dlp.exe and extracts curl-impersonate wrappers into Kunai's data dir", async () => {
    const sandbox = createInstallerSandbox("install-ps1-portable-helpers");
    const ytdlpBody = "MZ-portable-yt-dlp-fixture\n";
    const ytdlpDigest = createHash("sha256").update(ytdlpBody).digest("hex");
    const archive = createCurlImpersonateArchive(sandbox.root);
    try {
      await withReleaseFixture(
        {
          "/SHA2-256SUMS": {
            body: `${ytdlpDigest}  yt-dlp.exe\n${"b".repeat(64)}  yt-dlp_arm64.exe\n`,
          },
          "/yt-dlp.exe": { body: ytdlpBody },
          [`/${archive.asset}`]: { body: archive.bytes },
        },
        async (baseUrl, evidence) => {
          const result = await runPortableHelperProbe(
            {
              ...isolatedHelperEnv(sandbox),
              KUNAI_YTDLP_RELEASE_BASE: baseUrl,
              KUNAI_CURL_IMPERSONATE_RELEASE_BASE: baseUrl,
              KUNAI_CURL_IMPERSONATE_VERSION: "v2.2.1",
              KUNAI_CURL_IMPERSONATE_SHA256: archive.sha256,
            },
            [
              "$ytdlp = [bool](Install-PortableYtDlp)",
              "$imp = [bool](Install-PortableCurlImpersonate)",
              'Write-Output "RESULT ytdlp=$ytdlp impersonate=$imp"',
            ].join("\n"),
          );
          expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
          expect(result.stdout).toContain("RESULT ytdlp=True impersonate=True");
          expect(result.stdout).toContain("Installed yt-dlp ->");
          expect(result.stdout).toContain("Installed curl-impersonate ->");
          expect(readFileSync(join(sandbox.dataDir, "deps", "yt-dlp", "yt-dlp.exe"), "utf8")).toBe(
            ytdlpBody,
          );
          expect(
            existsSync(join(sandbox.dataDir, "deps", "curl-impersonate", "curl_chrome146.bat")),
          ).toBe(true);
          expect(existsSync(join(sandbox.dataDir, "deps", "curl-impersonate", "extract"))).toBe(
            false,
          );
          expect(evidence.requests).toContain("/SHA2-256SUMS");
          expect(evidence.requests).toContain("/yt-dlp.exe");
          expect(evidence.requests).toContain(`/${archive.asset}`);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("checksum mismatch leaves no dest and prints the exact winget id plus the impersonate releases URL", async () => {
    const sandbox = createInstallerSandbox("install-ps1-portable-helpers-mismatch");
    const ytdlpBody = "MZ-portable-yt-dlp-bad-checksum\n";
    const archive = createCurlImpersonateArchive(sandbox.root);
    try {
      await withReleaseFixture(
        {
          "/SHA2-256SUMS": { body: `${"a".repeat(64)}  yt-dlp.exe\n` },
          "/yt-dlp.exe": { body: ytdlpBody },
          [`/${archive.asset}`]: { body: archive.bytes },
        },
        async (baseUrl) => {
          const result = await runPortableHelperProbe(
            {
              ...isolatedHelperEnv(sandbox),
              KUNAI_YTDLP_RELEASE_BASE: baseUrl,
              KUNAI_CURL_IMPERSONATE_RELEASE_BASE: baseUrl,
              KUNAI_CURL_IMPERSONATE_VERSION: "v2.2.1",
              KUNAI_CURL_IMPERSONATE_SHA256: "f".repeat(64),
            },
            [
              "$ytdlp = [bool](Install-PortableYtDlp)",
              "$imp = [bool](Install-PortableCurlImpersonate)",
              'Write-Output "RESULT ytdlp=$ytdlp impersonate=$imp"',
            ].join("\n"),
          );
          expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
          expect(result.stdout).toContain("RESULT ytdlp=False impersonate=False");
          expect(result.stdout).toContain("winget install --id yt-dlp.yt-dlp -e");
          expect(result.stdout).toContain(
            "https://github.com/lexiforest/curl-impersonate/releases",
          );
          expect(existsSync(join(sandbox.dataDir, "deps", "yt-dlp", "yt-dlp.exe"))).toBe(false);
          expect(existsSync(join(sandbox.dataDir, "deps", "curl-impersonate"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("verified already-present dest files skip the GitHub download", async () => {
    const sandbox = createInstallerSandbox("install-ps1-portable-helpers-present");
    mkdirSync(join(sandbox.dataDir, "deps", "yt-dlp"), { recursive: true });
    mkdirSync(join(sandbox.dataDir, "deps", "curl-impersonate"), { recursive: true });
    const ytdlpBody = "MZ-already-present\n";
    const ytdlpDigest = createHash("sha256").update(ytdlpBody).digest("hex");
    writeFileSync(join(sandbox.dataDir, "deps", "yt-dlp", "yt-dlp.exe"), ytdlpBody);
    writeFileSync(join(sandbox.dataDir, "deps", "yt-dlp", "yt-dlp.exe.sha256"), `${ytdlpDigest}\n`);
    writeFileSync(
      join(sandbox.dataDir, "deps", "curl-impersonate", "curl_chrome146.bat"),
      "@echo off\r\n",
    );
    const backendBody = "MZ-curl-impersonate\n";
    const backendDigest = createHash("sha256").update(backendBody).digest("hex");
    writeFileSync(
      join(sandbox.dataDir, "deps", "curl-impersonate", "curl-impersonate.exe"),
      backendBody,
    );
    writeFileSync(
      join(sandbox.dataDir, "deps", "curl-impersonate", ".kunai-source.sha256"),
      `${"f7faa8c42b63b4a96245429e46956e11ae7d7076d60f65768c0018d3bb18d7e5"}\n`,
    );
    writeFileSync(
      join(sandbox.dataDir, "deps", "curl-impersonate", ".kunai-backend.sha256"),
      `${backendDigest}\n`,
    );
    try {
      await withReleaseFixture({}, async (_baseUrl, evidence) => {
        const result = await runPortableHelperProbe(
          {
            ...isolatedHelperEnv(sandbox),
            KUNAI_YTDLP_RELEASE_BASE: "http://127.0.0.1:1",
            KUNAI_CURL_IMPERSONATE_RELEASE_BASE: "http://127.0.0.1:1",
          },
          [
            "$ytdlp = [bool](Install-PortableYtDlp)",
            "$imp = [bool](Install-PortableCurlImpersonate)",
            'Write-Output "RESULT ytdlp=$ytdlp impersonate=$imp"',
          ].join("\n"),
        );
        expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
        expect(result.stdout).toContain("RESULT ytdlp=True impersonate=True");
        expect(result.stdout).toContain("yt-dlp already present");
        expect(result.stdout).toContain("curl-impersonate already present");
        expect(evidence.requests).toEqual([]);
      });
    } finally {
      sandbox.cleanup();
    }
  });

  test("repairs unverified managed helpers instead of trusting their filenames", async () => {
    const sandbox = createInstallerSandbox("install-ps1-portable-helpers-repair");
    const ytdlpDir = join(sandbox.dataDir, "deps", "yt-dlp");
    const impersonateDir = join(sandbox.dataDir, "deps", "curl-impersonate");
    mkdirSync(ytdlpDir, { recursive: true });
    mkdirSync(impersonateDir, { recursive: true });
    writeFileSync(join(ytdlpDir, "yt-dlp.exe"), "");
    writeFileSync(join(impersonateDir, "curl_chrome146.bat"), "@echo off\r\n");

    const ytdlpBody = "MZ-repaired-yt-dlp\n";
    const ytdlpDigest = createHash("sha256").update(ytdlpBody).digest("hex");
    const archive = createCurlImpersonateArchive(sandbox.root);
    try {
      await withReleaseFixture(
        {
          "/SHA2-256SUMS": { body: `${ytdlpDigest}  yt-dlp.exe\n` },
          "/yt-dlp.exe": { body: ytdlpBody },
          [`/${archive.asset}`]: { body: archive.bytes },
        },
        async (baseUrl, evidence) => {
          const result = await runPortableHelperProbe(
            {
              ...isolatedHelperEnv(sandbox),
              KUNAI_YTDLP_RELEASE_BASE: baseUrl,
              KUNAI_CURL_IMPERSONATE_RELEASE_BASE: baseUrl,
              KUNAI_CURL_IMPERSONATE_SHA256: archive.sha256,
            },
            [
              "$ytdlp = [bool](Install-PortableYtDlp)",
              "$imp = [bool](Install-PortableCurlImpersonate)",
              'Write-Output "RESULT ytdlp=$ytdlp impersonate=$imp"',
            ].join("\n"),
          );

          expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
          expect(result.stdout).toContain("RESULT ytdlp=True impersonate=True");
          expect(readFileSync(join(ytdlpDir, "yt-dlp.exe"), "utf8")).toBe(ytdlpBody);
          expect(existsSync(join(impersonateDir, "curl-impersonate.exe"))).toBe(true);
          expect(evidence.requests).toContain("/SHA2-256SUMS");
          expect(evidence.requests).toContain("/yt-dlp.exe");
          expect(evidence.requests).toContain(`/${archive.asset}`);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("replaces a leftover dest directory without nesting extract", async () => {
    const sandbox = createInstallerSandbox("install-ps1-portable-helpers-replace");
    const destDir = join(sandbox.dataDir, "deps", "curl-impersonate");
    mkdirSync(destDir, { recursive: true });
    writeFileSync(join(destDir, "leftover.txt"), "stale");
    const ytdlpBody = "MZ-portable-yt-dlp-replace\n";
    const ytdlpDigest = createHash("sha256").update(ytdlpBody).digest("hex");
    const archive = createCurlImpersonateArchive(sandbox.root);
    try {
      await withReleaseFixture(
        {
          "/SHA2-256SUMS": { body: `${ytdlpDigest}  yt-dlp.exe\n` },
          "/yt-dlp.exe": { body: ytdlpBody },
          [`/${archive.asset}`]: { body: archive.bytes },
        },
        async (baseUrl) => {
          const result = await runPortableHelperProbe(
            {
              ...isolatedHelperEnv(sandbox),
              KUNAI_YTDLP_RELEASE_BASE: baseUrl,
              KUNAI_CURL_IMPERSONATE_RELEASE_BASE: baseUrl,
              KUNAI_CURL_IMPERSONATE_VERSION: "v2.2.1",
              KUNAI_CURL_IMPERSONATE_SHA256: archive.sha256,
            },
            [
              "$ytdlp = [bool](Install-PortableYtDlp)",
              "$imp = [bool](Install-PortableCurlImpersonate)",
              'Write-Output "RESULT ytdlp=$ytdlp impersonate=$imp"',
            ].join("\n"),
          );
          expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
          expect(result.stdout).toContain("RESULT ytdlp=True impersonate=True");
          expect(existsSync(join(destDir, "leftover.txt"))).toBe(false);
          expect(existsSync(join(destDir, "extract"))).toBe(false);
          expect(existsSync(join(destDir, "curl_chrome146.bat"))).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  /**
   * `chmod 0o500` is only a lock for a user the mode bits apply to. Windows
   * ACLs are not chmod at all, and root ignores the bits outright — under
   * either, `Remove-Item -Recurse` succeeds, the fail-closed branch is never
   * reached, and the assertions below quietly test nothing. Skip rather than
   * pass vacuously: a container suite running as uid 0 is the common case.
   */
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "does not nest extract when a locked dest directory cannot be replaced",
    async () => {
      const sandbox = createInstallerSandbox("install-ps1-portable-helpers-locked");
      const destDir = join(sandbox.dataDir, "deps", "curl-impersonate");
      mkdirSync(destDir, { recursive: true });
      writeFileSync(join(destDir, "leftover.txt"), "locked");
      chmodSync(destDir, 0o500);
      const ytdlpBody = "MZ-portable-yt-dlp-locked\n";
      const ytdlpDigest = createHash("sha256").update(ytdlpBody).digest("hex");
      const archive = createCurlImpersonateArchive(sandbox.root);
      try {
        await withReleaseFixture(
          {
            "/SHA2-256SUMS": { body: `${ytdlpDigest}  yt-dlp.exe\n` },
            "/yt-dlp.exe": { body: ytdlpBody },
            [`/${archive.asset}`]: { body: archive.bytes },
          },
          async (baseUrl) => {
            const result = await runPortableHelperProbe(
              {
                ...isolatedHelperEnv(sandbox),
                KUNAI_YTDLP_RELEASE_BASE: baseUrl,
                KUNAI_CURL_IMPERSONATE_RELEASE_BASE: baseUrl,
                KUNAI_CURL_IMPERSONATE_VERSION: "v2.2.1",
                KUNAI_CURL_IMPERSONATE_SHA256: archive.sha256,
              },
              [
                "$ytdlp = [bool](Install-PortableYtDlp)",
                "$imp = [bool](Install-PortableCurlImpersonate)",
                'Write-Output "RESULT ytdlp=$ytdlp impersonate=$imp"',
              ].join("\n"),
            );
            expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
            expect(result.stdout).toContain("RESULT ytdlp=True impersonate=False");
            expect(result.stdout).toContain(
              "Could not replace the existing curl-impersonate directory",
            );
            expect(existsSync(join(destDir, "extract"))).toBe(false);
            expect(existsSync(join(destDir, "curl_chrome146.bat"))).toBe(false);
            expect(existsSync(join(destDir, "leftover.txt"))).toBe(true);
          },
        );
      } finally {
        chmodSync(destDir, 0o755);
        sandbox.cleanup();
      }
    },
  );
});

/**
 * Windows parity for the PATH-conflict remediation added to install.sh. The
 * PowerShell version tested only the winner, and only against npm, so every
 * other manager fell through to a generic "move $BinDir ahead" line and never
 * learned the command that removes the competing install.
 */
describePwsh("install.ps1 PATH conflict remediation", () => {
  function extractFn(name: string): string {
    return `Invoke-Expression ([regex]::Match($src, "(?ms)^function ${name} \\{.*?^\\}").Value)`;
  }

  function evalPathFns(body: string): string {
    const script = [
      `$src = Get-Content -Raw ${JSON.stringify(INSTALL_PS1)}`,
      'function Write-Info { param($m) Write-Host "> $m" }',
      'function Write-Warn { param($m) Write-Host "! $m" }',
      '$Package = "@kitsunekode/kunai"',
      extractFn("Get-PathConflictRemedy"),
      extractFn("Write-KunaiPathDiagnostic"),
      body,
    ].join("\n");
    const result = spawnSync("pwsh", ["-NoProfile", "-Command", script], { encoding: "utf8" });
    expect(result.stderr, result.stderr).not.toContain("ParserError");
    return `${result.stdout}${result.stderr}`;
  }

  function remedyTable(): Record<string, string> {
    const probe = [
      "foreach ($e in @(",
      '  "C:\\Users\\u\\.bun\\bin\\kunai.exe",',
      '  "C:\\Users\\u\\AppData\\Roaming\\npm\\kunai.cmd",',
      '  "C:\\Users\\u\\AppData\\Roaming\\nvm\\v22\\kunai.cmd",',
      '  "C:\\Users\\u\\AppData\\Local\\fnm_multishells\\123_456\\kunai.cmd",',
      '  "C:\\Users\\u\\AppData\\Local\\pnpm\\kunai.exe",',
      '  "C:\\Users\\u\\.yarn\\bin\\kunai.cmd",',
      '  "C:\\Users\\u\\scoop\\shims\\kunai.exe",',
      '  "C:\\ProgramData\\chocolatey\\bin\\kunai.exe",',
      '  "C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Packages\\kunai.exe",',
      '  "C:\\tools\\kunai.exe")) {',
      '  Write-Output "$e|$(Get-PathConflictRemedy $e)"',
      "}",
    ].join("\n");
    return Object.fromEntries(
      evalPathFns(probe)
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.includes("|"))
        .map((line) => {
          const index = line.lastIndexOf("|");
          return [line.slice(0, index), line.slice(index + 1)];
        }),
    );
  }

  test("each Windows package manager maps to its own removal command", () => {
    const table = remedyTable();
    expect(table["C:\\Users\\u\\.bun\\bin\\kunai.exe"]).toBe(
      "bun remove --global @kitsunekode/kunai",
    );
    expect(table["C:\\Users\\u\\AppData\\Roaming\\npm\\kunai.cmd"]).toBe(
      "npm uninstall -g @kitsunekode/kunai",
    );
    expect(table["C:\\Users\\u\\AppData\\Roaming\\nvm\\v22\\kunai.cmd"]).toBe(
      "npm uninstall -g @kitsunekode/kunai",
    );
    expect(table["C:\\Users\\u\\AppData\\Local\\fnm_multishells\\123_456\\kunai.cmd"]).toBe(
      "npm uninstall -g @kitsunekode/kunai",
    );
    expect(table["C:\\Users\\u\\AppData\\Local\\pnpm\\kunai.exe"]).toBe(
      "pnpm remove --global @kitsunekode/kunai",
    );
    expect(table["C:\\Users\\u\\.yarn\\bin\\kunai.cmd"]).toBe(
      "yarn global remove @kitsunekode/kunai",
    );
    expect(table["C:\\Users\\u\\scoop\\shims\\kunai.exe"]).toBe("scoop uninstall kunai");
    expect(table["C:\\ProgramData\\chocolatey\\bin\\kunai.exe"]).toBe("choco uninstall kunai");
    expect(table["C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Packages\\kunai.exe"]).toBe(
      "winget uninstall kunai",
    );
  });

  test("an unrecognised install still yields a line naming its path", () => {
    expect(remedyTable()["C:\\tools\\kunai.exe"]).toBe("# remove or rename C:\\tools\\kunai.exe");
  });

  test("a conflict lists every competing install, not only the winner", () => {
    const output = evalPathFns(
      [
        "$BinDir = 'C:\\Users\\u\\AppData\\Local\\kunai\\bin'",
        "function Get-KunaiPathCandidates {",
        "  return @(",
        "    'C:\\Users\\u\\AppData\\Roaming\\npm\\kunai.cmd',",
        "    'C:\\Users\\u\\.bun\\bin\\kunai.exe',",
        "    'C:\\Users\\u\\AppData\\Local\\kunai\\bin\\kunai.exe'",
        "  )",
        "}",
        "Write-KunaiPathDiagnostic 'C:\\Users\\u\\AppData\\Local\\kunai\\bin\\kunai.exe'",
      ].join("\n"),
    );
    expect(output).toContain("Another kunai comes earlier on your PATH");
    expect(output).toContain("C:\\Users\\u\\AppData\\Roaming\\npm\\kunai.cmd");
    expect(output).toContain("C:\\Users\\u\\.bun\\bin\\kunai.exe");
    expect(output).toContain("npm uninstall -g @kitsunekode/kunai");
    expect(output).toContain("bun remove --global @kitsunekode/kunai");
    expect(output).toContain("put C:\\Users\\u\\AppData\\Local\\kunai\\bin earlier in your PATH");
    expect(output).toContain("Get-Command kunai -All");
  });
});

/**
 * Parity with install.sh: a payload on a console gets one \\r-updated line,
 * and a failed transfer wipes it so the error is not printed under a 100% bar.
 */
describePwsh("install.ps1 download progress", () => {
  function evalProgressFns(body: string): string {
    const script = [
      `$src = Get-Content -Raw ${JSON.stringify(INSTALL_PS1)}`,
      'Invoke-Expression ([regex]::Match($src, "(?ms)^function Format-ByteSize \\{.*?^\\}").Value)',
      'Invoke-Expression ([regex]::Match($src, "(?ms)^function Write-DownloadProgress \\{.*?^\\}").Value)',
      'Invoke-Expression ([regex]::Match($src, "(?ms)^function Clear-DownloadProgress \\{.*?^\\}").Value)',
      body,
    ].join("\n");
    const result = spawnSync("pwsh", ["-NoProfile", "-Command", script], { encoding: "utf8" });
    expect(result.stderr, result.stderr).not.toContain("ParserError");
    return `${result.stdout}${result.stderr}`;
  }

  test("a completed payload renders size, rate, bar and percent", () => {
    const output = evalProgressFns(
      "Write-DownloadProgress -Label 'kunai-windows-x64.zip' -Received 40894464 -Total 40894464 -Seconds 8; Write-Host ''",
    );
    expect(output).toContain("kunai-windows-x64.zip");
    expect(output).toMatch(/MiB/);
    expect(output).toContain("[####################]");
    expect(output).toContain("100%");
  });

  test("a four-digit size keeps the percentage visible in 80 columns", () => {
    const output = evalProgressFns(
      "Write-DownloadProgress -Label 'kunai-windows-x64.zip' -Received 1024000 -Total 1024000 -Seconds 1",
    );
    expect(output.trimEnd()).toEndWith("100%");
  });

  test("byte sizes use a dot so a non-English host still matches install.sh", () => {
    const output = evalProgressFns("Write-Output (Format-ByteSize 1048576)");
    expect(output.trim()).toBe("1.0 MiB");
  });

  test("Invoke-BoundedDownload wipes a failed transfer instead of drawing 100%", () => {
    const source = readFileSync(INSTALL_PS1, "utf8");
    const fn = /^function Invoke-BoundedDownload \{[\s\S]*?^\}/m.exec(source)?.[0];
    expect(fn, "could not extract Invoke-BoundedDownload").toBeTruthy();
    expect(fn!).toContain("Clear-DownloadProgress");
    expect(fn!).toContain("DownloadProgressMinBytes");
    // Final frame only on a finished payload, matching install.sh after #322.
    expect(fn!).toMatch(/Write-DownloadProgress[\s\S]*Write-DownloadProgress/);
  });
});

// ---------------------------------------------------------------------------
// Dedicated profile contract (KUNAI_CONFIG_DIR) — same guarantees as the
// install.sh suite, plus a real install→upgrade→uninstall lifecycle that only
// executes on Windows (the POSIX lifecycle lives in install-scripts.test.ts).
// ---------------------------------------------------------------------------

describePwsh("install.ps1 dedicated profile contract", () => {
  const dryRun = ["-DryRun", "-Yes", "-SkipDeps", "-Version", "9.8.7"];
  // A hosted Windows runner's TEMP is commonly an 8.3 short name — the exact
  // mixed spelling this describe's guards must handle.
  const shortTemp =
    process.platform === "win32" && /(?:^|\\)[^\\]*~\d+(?:\\|$)/.test(tmpdir())
      ? tmpdir()
      : undefined;

  test("a profile-only dry run reports the derived layout and writes nothing", () => {
    const sandbox = createInstallerSandbox("install-ps1-profile-dry", { freshProfile: true });
    try {
      const result = runInstallPs1(dryRun, profileOnlyInstallerEnv(sandbox.env));
      expect(result.status).toBe(0);
      const out = `${result.stdout}${result.stderr}`;
      // Derived version/launcher paths under the profile root, the schema-2
      // manifest write, and manual activation guidance — never an rc write.
      expect(out).toContain(join(sandbox.profileDir, "config", "install.json"));
      expect(out).toContain(join(sandbox.profileDir, "data", "versions"));
      expect(out).toContain("kunai.cmd");
      // Direct wrapper invocation guidance — the wrapper binds its own
      // profile, so no env var is needed.
      expect(out).toContain("Invoke its profile launcher directly");
      expect(existsSync(sandbox.profileDir)).toBe(false);
      expect(existsSync(join(sandbox.root, ".bashrc"))).toBe(false);
      expect(existsSync(join(sandbox.root, ".profile"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("a profile dry run for a pre-0.4.0 payload is refused with exit 2", () => {
    const sandbox = createInstallerSandbox("install-ps1-profile-old", { freshProfile: true });
    try {
      const result = runInstallPs1(
        ["-DryRun", "-Yes", "-SkipDeps", "-Version", "0.3.9"],
        profileOnlyInstallerEnv(sandbox.env),
      );
      expect(result.status).toBe(2);
      expect(`${result.stdout}${result.stderr}`).toContain(
        "Windows profile installs require Kunai 0.4.0 or later.",
      );
      expect(existsSync(join(sandbox.profileDir, ".kunai-profile"))).toBe(false);
      expect(existsSync(join(sandbox.profileDir, "config", "install.json"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("a KUNAI_BIN_DIR outside the profile is refused before any write", () => {
    const sandbox = createInstallerSandbox("install-ps1-profile-extbin", {
      freshProfile: true,
    });
    try {
      const env = {
        ...profileOnlyInstallerEnv(sandbox.env),
        KUNAI_BIN_DIR: join(sandbox.root, "localappdata", "kunai", "bin"),
      };
      const result = runInstallPs1(dryRun, env);
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain("KUNAI_BIN_DIR");
      expect(existsSync(sandbox.profileDir)).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test.each(["rel/p", "", " /profile", "/bad\fprofile"])(
    "a malformed KUNAI_CONFIG_DIR (%j) is refused before any write",
    (value) => {
      const sandbox = createInstallerSandbox("install-ps1-profile-bad", { freshProfile: true });
      try {
        const env = { ...profileOnlyInstallerEnv(sandbox.env), KUNAI_CONFIG_DIR: value };
        const result = runInstallPs1(dryRun, env);
        expect(result.status).toBe(2);
        expect(`${result.stdout}${result.stderr}`).toContain("absolute path");
        expect(existsSync(join(sandbox.profileDir, ".kunai-profile"))).toBe(false);
      } finally {
        sandbox.cleanup();
      }
    },
  );

  test.each([
    ["KUNAI_DATA_DIR", "data"],
    ["KUNAI_DATA_DIR", ""],
    ["KUNAI_CACHE_DIR", "cache"],
    ["KUNAI_CACHE_DIR", ""],
  ])("a %s override that names no derived dir (%j) is refused", (key, value) => {
    const sandbox = createInstallerSandbox("install-ps1-profile-split", { freshProfile: true });
    try {
      const env = {
        ...profileOnlyInstallerEnv(sandbox.env),
        [key]: value === "" ? "" : join(sandbox.root, value),
      };
      const result = runInstallPs1(dryRun, env);
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain("KUNAI_");
    } finally {
      sandbox.cleanup();
    }
  });

  test("a nonempty root without a marker is refused and never adopted", () => {
    const sandbox = createInstallerSandbox("install-ps1-profile-unmarked", { freshProfile: true });
    try {
      mkdirSync(sandbox.profileDir, { recursive: true });
      const sentinel = join(sandbox.profileDir, "unrelated.txt");
      writeFileSync(sentinel, "not kunai\n");
      const result = runInstallPs1(dryRun, profileOnlyInstallerEnv(sandbox.env));
      expect(result.status).toBe(2);
      expect(`${result.stdout}${result.stderr}`).toContain(".kunai-profile");
      expect(readFileSync(sentinel, "utf8")).toBe("not kunai\n");
      expect(existsSync(join(sandbox.profileDir, ".kunai-profile"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test.each([
    ["the home directory", (s: ReturnType<typeof createInstallerSandbox>) => s.root],
    ["an ancestor of home", (s: ReturnType<typeof createInstallerSandbox>) => dirname(s.root)],
    [
      "a platform-default Kunai directory",
      // install.ps1's config default is APPDATA/kunai → <root>/appdata/kunai.
      (s: ReturnType<typeof createInstallerSandbox>) => join(s.root, "appdata", "kunai"),
    ],
  ])("a hazardous profile root (%s) is refused", (_label, pick) => {
    const sandbox = createInstallerSandbox("install-ps1-profile-hazard", { freshProfile: true });
    try {
      const env = { ...profileOnlyInstallerEnv(sandbox.env), KUNAI_CONFIG_DIR: pick(sandbox) };
      const result = runInstallPs1(dryRun, env);
      expect(result.status).toBe(2);
      expect(`${result.stdout}${result.stderr}`).toContain("KUNAI_CONFIG_DIR");
    } finally {
      sandbox.cleanup();
    }
  });

  // 8.3 short names must not bypass the hazardous-root checks: both the
  // PowerShell guard and the CLI guard compare the canonical spelling.
  test.skipIf(shortTemp === undefined)(
    "an 8.3-aliased profile root is refused by the PowerShell installer and the CLI",
    () => {
      const sandbox = createInstallerSandbox("install-ps1-profile-shortname", {
        freshProfile: true,
      });
      try {
        const shortRoot = join(shortTemp!, basename(sandbox.root));
        expect(shortRoot.toLowerCase()).not.toBe(sandbox.root.toLowerCase());
        expect(realpathSync.native(shortRoot)).toBe(sandbox.root);
        mkdirSync(join(sandbox.root, "userprofile"), { recursive: true });
        mkdirSync(join(sandbox.root, "appdata", "kunai"), { recursive: true });
        for (const [root, diagnostic] of [
          [join(shortRoot, "userprofile"), "ancestor of home"],
          [
            join(shortRoot, "appdata", "kunai", "future-profile"),
            "overlaps a platform-default Kunai directory",
          ],
        ] as const) {
          const env = { ...profileOnlyInstallerEnv(sandbox.env), KUNAI_CONFIG_DIR: root };
          const result = runInstallPs1(dryRun, env);
          expect(result.status).not.toBe(0);
          const installerOut = `${result.stdout}${result.stderr}`;
          expect(installerOut).toContain(root);
          expect(installerOut).toContain(diagnostic);

          const proc = spawnSync(
            process.execPath,
            [join(REPO_ROOT, "apps/cli/src/main.ts"), "--version"],
            { encoding: "utf8", env },
          );
          expect(proc.status).toBe(2);
          const cliOut = `${proc.stdout}${proc.stderr}`;
          expect(cliOut).toContain(root);
          expect(cliOut).toContain(diagnostic);

          expect(existsSync(join(root, ".kunai-profile"))).toBe(false);
        }
        expect(existsSync(join(sandbox.root, "appdata", "kunai", "future-profile"))).toBe(false);
      } finally {
        sandbox.cleanup();
      }
    },
  );

  test("an absent child under an aliased parent is accepted and stays absent", () => {
    const sandbox = createInstallerSandbox("install-ps1-profile-alias-ok", {
      freshProfile: true,
    });
    try {
      // Lexically the root sits under `alias`, physically under `real` — both
      // legitimate, the ancestor link is followed rather than refused.
      const real = join(sandbox.root, "real");
      const alias = join(sandbox.root, "alias");
      mkdirSync(real, { recursive: true });
      symlinkSync(real, alias, process.platform === "win32" ? "junction" : "dir");
      const root = join(alias, "profile");

      const env = { ...profileOnlyInstallerEnv(sandbox.env), KUNAI_CONFIG_DIR: root };
      const result = runInstallPs1(dryRun, env);
      expect(result.status, `${result.stdout}--ERR--${result.stderr}`).toBe(0);
      expect(existsSync(join(real, "profile"))).toBe(false);
      expect(existsSync(root)).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("a profile root that is itself a symlink is refused", () => {
    const sandbox = createInstallerSandbox("install-ps1-profile-alias-root", {
      freshProfile: true,
    });
    try {
      const real = join(sandbox.root, "real");
      const alias = join(sandbox.root, "alias");
      mkdirSync(real, { recursive: true });
      symlinkSync(real, alias, process.platform === "win32" ? "junction" : "dir");

      const env = { ...profileOnlyInstallerEnv(sandbox.env), KUNAI_CONFIG_DIR: alias };
      const result = runInstallPs1(dryRun, env);
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain("KUNAI_CONFIG_DIR");
    } finally {
      sandbox.cleanup();
    }
  });

  test("an aliased child that resolves onto a default dir is refused", () => {
    const sandbox = createInstallerSandbox("install-ps1-profile-alias-default", {
      freshProfile: true,
    });
    try {
      // Lexically `alias/kunai` and `appdata/kunai` are disjoint paths — only
      // the physical comparison reveals they are the same directory.
      const alias = join(sandbox.root, "alias");
      // The junction target must exist on Windows before the link is created.
      mkdirSync(join(sandbox.root, "appdata"), { recursive: true });
      symlinkSync(
        join(sandbox.root, "appdata"),
        alias,
        process.platform === "win32" ? "junction" : "dir",
      );
      const env = {
        ...profileOnlyInstallerEnv(sandbox.env),
        KUNAI_CONFIG_DIR: join(alias, "kunai"),
      };
      const result = runInstallPs1(dryRun, env);
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toMatch(/overlaps|platform-default/);
    } finally {
      sandbox.cleanup();
    }
  });

  test("a Windows default-layout dry run plans APPDATA/LOCALAPPDATA and writes nothing", () => {
    const sandbox = createInstallerSandbox("install-ps1-default-dry");
    try {
      const env = { ...profileOnlyInstallerEnv(sandbox.env) };
      delete env.KUNAI_CONFIG_DIR;
      delete env.KUNAI_DATA_DIR;
      delete env.KUNAI_CACHE_DIR;
      delete env.KUNAI_BIN_DIR;
      const result = runInstallPs1(dryRun, env);
      expect(result.status, `${result.stdout}--ERR--${result.stderr}`).toBe(0);
      const out = `${result.stdout}${result.stderr}`;
      // APPDATA carries config + manifest; LOCALAPPDATA carries data/versions
      // and the launcher.
      expect(out).toContain(join(sandbox.root, "appdata", "kunai", "install.json"));
      expect(out).toContain(join(sandbox.root, "localappdata", "kunai", "versions"));
      expect(out).toContain(join(sandbox.root, "localappdata", "kunai", "bin", "kunai.exe"));
      expect(existsSync(join(sandbox.root, "appdata", "kunai"))).toBe(false);
      expect(existsSync(join(sandbox.root, "localappdata", "kunai"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  // The activation path copies a synthetic asset (never executes it), and the
  // CLI child runs real `upgrade`/`uninstall --purge` against the fixture
  // server. Skipped everywhere but Windows.
  test.skipIf(process.platform !== "win32")(
    "installs, upgrades and purges a real profile without touching account-wide state",
    async () => {
      const asset = hostWindowsAsset();
      const v1Body = "MZ-synthetic-9.8.7";
      const v2Body = "MZ-synthetic-9.8.8";
      const sumsFor = (body: string) =>
        `${createHash("sha256").update(body).digest("hex")}  ${asset}\n`;

      const sandbox = createInstallerSandbox("install-ps1-profile (lifecycle)!", {
        freshProfile: true,
      });
      const defaultSentinels = [
        join(sandbox.root, "appdata", "kunai", "sentinel.txt"),
        join(sandbox.root, "localappdata", "kunai", "sentinel.txt"),
      ];
      for (const sentinel of defaultSentinels) {
        mkdirSync(dirname(sentinel), { recursive: true });
        writeFileSync(sentinel, "default profile\n");
      }
      const markerPath = join(sandbox.profileDir, ".kunai-profile");
      const launcher = join(sandbox.profileDir, "bin", "kunai.cmd");

      const runKunai = async (args: string[], env: NodeJS.ProcessEnv) => {
        const proc = Bun.spawn(
          [process.execPath, join(REPO_ROOT, "apps/cli/src/main.ts"), ...args],
          { env, stdout: "pipe", stderr: "pipe" },
        );
        const [stdout, stderr, status] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        return { status, stdout, stderr };
      };

      try {
        await withReleaseFixture(
          {
            [`/download/v9.8.7/${asset}`]: { body: v1Body },
            "/download/v9.8.7/SHA256SUMS": { body: sumsFor(v1Body) },
            [`/download/v9.8.8/${asset}`]: { body: v2Body },
            "/download/v9.8.8/SHA256SUMS": { body: sumsFor(v2Body) },
            "/latest": { body: JSON.stringify({ tag_name: "v9.8.8" }) },
          },
          async (baseUrl) => {
            // No KUNAI_SKIP_PATH_UPDATE: the profile branch itself must prove
            // User PATH is never written.
            const env = {
              ...profileOnlyInstallerEnv(sandbox.env),
              KUNAI_DL_BASE: baseUrl,
              KUNAI_RELEASES_API: `${baseUrl}/latest`,
            };
            // Prove the wrapper binds its own profile without KUNAI_CONFIG_DIR
            // in the invoking shell: the version store payload is the compiled
            // probe fixture, which exercises prepareCliProfile's own inference.
            const probe = join(sandbox.root, "profile-probe.exe");
            const compiled = Bun.spawnSync(
              [
                process.execPath,
                "build",
                join(
                  REPO_ROOT,
                  "apps/cli/test/integration/fixtures/windows-profile-launcher-probe.ts",
                ),
                "--compile",
                "--outfile",
                probe,
              ],
              { env, stdout: "pipe", stderr: "pipe" },
            );
            expect(compiled.exitCode, compiled.stderr.toString()).toBe(0);
            // A CALL through a calling batch must also survive the rename: the
            // caller continues only if the launcher returns the payload status
            // without popping the caller's own batch context.
            const caller = join(sandbox.root, "profile caller.cmd");
            writeFileSync(
              caller,
              [
                "@echo off",
                "setlocal EnableExtensions DisableDelayedExpansion",
                'call "%KUNAI_TEST_PROFILE_LAUNCHER%" %*',
                "if not errorlevel 37 exit /b 90",
                "if errorlevel 38 exit /b 91",
                "if defined KUNAI_CONFIG_DIR exit /b 92",
                "echo caller continued",
                "exit /b 37",
                "",
              ].join("\r\n"),
            );
            const assertProfileLauncher = async (
              version: string,
              originalBody: string,
              launcherEnv: NodeJS.ProcessEnv,
              options: {
                rename?: boolean;
                fromBatch?: boolean;
                status?: number;
                explicitProfile?: string;
              } = {},
            ) => {
              const { rename = false, fromBatch = false, status = 37, explicitProfile } = options;
              const versionedPath = join(
                sandbox.profileDir,
                "data",
                "versions",
                version,
                "kunai.exe",
              );
              const movedLauncher = `${launcher}.probe-renamed`;
              copyFileSync(probe, versionedPath);
              try {
                const wrapperEnv: NodeJS.ProcessEnv = {
                  ...launcherEnv,
                  KUNAI_TEST_PROFILE_LAUNCHER: launcher,
                  KUNAI_TEST_PROFILE_ENTRYPOINT: fromBatch ? caller : launcher,
                  KUNAI_TEST_MOVED_LAUNCHER: rename ? movedLauncher : "",
                  KUNAI_TEST_PROFILE_STATUS: String(status),
                  ERRORLEVEL: "123",
                };
                if (explicitProfile === undefined) delete wrapperEnv.KUNAI_CONFIG_DIR;
                else wrapperEnv.KUNAI_CONFIG_DIR = explicitProfile;
                const wrapped = Bun.spawn(
                  [
                    PWSH_PATH,
                    "-NoProfile",
                    "-Command",
                    "& $env:KUNAI_TEST_PROFILE_ENTRYPOINT 'plain(parentheses)' 'quoted & argument' 'literal!KUNAI_CONFIG_DIR!' ; exit $LASTEXITCODE",
                  ],
                  { env: wrapperEnv, stdout: "pipe", stderr: "pipe" },
                );
                const [wrappedStdout, wrappedStderr, wrappedStatus] = await Promise.all([
                  new Response(wrapped.stdout).text(),
                  new Response(wrapped.stderr).text(),
                  wrapped.exited,
                ]);
                expect(wrappedStatus, `stdout: ${wrappedStdout}\nstderr: ${wrappedStderr}`).toBe(
                  status,
                );
                const [json, ...continuation] = wrappedStdout.trim().split(/\r?\n/);
                expect(continuation).toEqual(fromBatch ? ["caller continued"] : []);
                expect(JSON.parse(json ?? "")).toEqual({
                  profile: explicitProfile ?? sandbox.profileDir,
                  args: ["plain(parentheses)", "quoted & argument", "literal!KUNAI_CONFIG_DIR!"],
                });
                expect(wrappedStderr).toBe("");
                expect(existsSync(movedLauncher)).toBe(rename);
              } finally {
                if (existsSync(movedLauncher)) renameSync(movedLauncher, launcher);
                writeFileSync(versionedPath, originalBody);
              }
            };

            const install = await runInstallPs1Async(
              ["-Yes", "-SkipDeps", "-Version", "9.8.7"],
              env,
            );
            expect(install.status, `${install.stdout}--ERR--${install.stderr}`).toBe(0);
            expect(`${install.stdout}${install.stderr}`).toContain("PATH was not changed");
            expect(readFileSync(markerPath, "utf8")).toBe("kunai-profile-v1\n");
            expect(existsSync(launcher)).toBe(true);
            // The Windows payload lives in the version store only — never a
            // competing .exe in the profile bin.
            expect(existsSync(join(sandbox.profileDir, "bin", "kunai.exe"))).toBe(false);

            await assertProfileLauncher("9.8.7", v1Body, env, { status: 0 });

            const sibling = join(sandbox.profileDir, "keep-me.txt");
            writeFileSync(sibling, "unrelated\n");
            writeFileSync(join(sandbox.profileDir, "data", "kunai-data.sqlite"), "sqlite\n");
            mkdirSync(join(sandbox.profileDir, "tmp"), { recursive: true });
            writeFileSync(join(sandbox.profileDir, "tmp", "scratch"), "tmp\n");

            const upgrade = await runKunai(["upgrade"], env);
            expect(upgrade.status, `${upgrade.stdout}--ERR--${upgrade.stderr}`).toBe(0);
            const manifest = readInstallerManifest(sandbox.configDir);
            expect(manifest.activeVersion).toBe("9.8.8");

            await assertProfileLauncher("9.8.8", v2Body, env, { rename: true });
            await assertProfileLauncher("9.8.8", v2Body, env, { rename: true, fromBatch: true });

            // An explicit KUNAI_CONFIG_DIR still takes precedence over the
            // payload's inferred profile.
            const explicitProfile = join(sandbox.root, "explicit-profile");
            mkdirSync(explicitProfile);
            writeFileSync(join(explicitProfile, ".kunai-profile"), "kunai-profile-v1\n");
            await assertProfileLauncher("9.8.8", v2Body, env, { explicitProfile });

            // A launcher whose payload is gone must fail nonzero and silent —
            // never fall back to the default profile.
            const activePath = join(sandbox.profileDir, "data", "versions", "9.8.8", "kunai.exe");
            const savedPath = `${activePath}.probe-saved`;
            renameSync(activePath, savedPath);
            try {
              const missingEnv: NodeJS.ProcessEnv = {
                ...env,
                KUNAI_TEST_PROFILE_ENTRYPOINT: launcher,
              };
              delete missingEnv.KUNAI_CONFIG_DIR;
              const missing = Bun.spawnSync(
                [
                  PWSH_PATH,
                  "-NoProfile",
                  "-Command",
                  "& $env:KUNAI_TEST_PROFILE_ENTRYPOINT; exit $LASTEXITCODE",
                ],
                { env: missingEnv, stdout: "pipe", stderr: "pipe" },
              );
              expect(missing.exitCode, missing.stderr.toString()).not.toBe(0);
              expect(missing.stdout.toString().trim()).toBe("");
            } finally {
              renameSync(savedPath, activePath);
            }

            const uninstall = await runKunai(["uninstall", "--purge"], env);
            expect(uninstall.status, `${uninstall.stdout}--ERR--${uninstall.stderr}`).toBe(0);
            expect(existsSync(launcher)).toBe(false);
            expect(existsSync(join(sandbox.profileDir, "data"))).toBe(false);
            expect(existsSync(join(sandbox.profileDir, "cache"))).toBe(false);
            expect(existsSync(join(sandbox.profileDir, "config"))).toBe(false);
            expect(existsSync(join(sandbox.profileDir, "tmp"))).toBe(false);
            expect(readFileSync(markerPath, "utf8")).toBe("kunai-profile-v1\n");
            expect(readFileSync(sibling, "utf8")).toBe("unrelated\n");
            for (const sentinel of defaultSentinels) {
              expect(readFileSync(sentinel, "utf8")).toBe("default profile\n");
            }
          },
        );
      } finally {
        sandbox.cleanup();
      }
    },
  );
});
