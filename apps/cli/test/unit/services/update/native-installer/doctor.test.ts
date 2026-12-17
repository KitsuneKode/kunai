import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { buildRemediationLines, MPV_INSTALL } from "@/infra/os/install-commands";
import { emptyMpvHardwareAccelProbe } from "@/infra/player/mpv-hwaccel-probe";
import {
  buildDoctorReport,
  formatDoctorReportText,
} from "@/services/update/native-installer/doctor";
import {
  binaryFileName,
  getInstallLayoutPaths,
  versionBinaryPath,
} from "@/services/update/native-installer/install-layout";

// PATH lookup on Windows goes through PATHEXT, so a bare `kunai` file is never
// a candidate there. Seed the launcher under the name the platform really uses.
const LAUNCHER_NAME = binaryFileName();
import { beginInstallTransaction } from "@/services/update/native-installer/transaction";
import { writeInstalledVersionMetadata } from "@/services/update/native-installer/version-metadata";
import type { CapabilitySnapshot } from "@/ui";

const FIXED_DATE = "2026-07-21T10:00:00.000Z";
const made: string[] = [];

afterEach(async () => {
  for (const dir of made.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function emptyCapabilities(overrides: Partial<CapabilitySnapshot> = {}): CapabilitySnapshot {
  return {
    mpv: true,
    mpvRequired: true,
    vlc: true,
    vlcRequired: false,
    ffprobe: true,
    ytDlp: true,
    curl: { present: true, impersonates: true, profile: "chrome150" },
    image: {
      terminal: "unknown",
      protocol: "none",
      renderer: "none",
      available: false,
      reason: "test",
    },
    mpvHardwareAccel: emptyMpvHardwareAccelProbe("not-probed"),
    issues: [],
    ...overrides,
  };
}

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), "kunai-doctor-"));
  made.push(root);
  const layout = getInstallLayoutPaths({
    dataDir: join(root, "data"),
    cacheDir: join(root, "cache"),
    configDir: join(root, "config"),
    launcherPath: join(root, "bin", LAUNCHER_NAME),
    platform: process.platform === "win32" ? "win32" : "linux",
  });
  await mkdir(layout.versionsDir, { recursive: true });
  await mkdir(layout.locksDir, { recursive: true });
  await mkdir(layout.transactionsDir, { recursive: true });
  await mkdir(layout.stagingRoot, { recursive: true });
  await mkdir(layout.configDir, { recursive: true });
  await mkdir(join(root, "bin"), { recursive: true });
  return { root, layout };
}

type TreeSnapshot = Record<string, string>;

async function snapshotTree(root: string): Promise<TreeSnapshot> {
  const out: TreeSnapshot = {};

  async function walk(dir: string): Promise<void> {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      return;
    }
    for (const name of entries.sort()) {
      const full = join(dir, name);
      const rel = relative(root, full);
      const info = await stat(full);
      if (info.isDirectory()) {
        out[`${rel}/`] = "dir";
        await walk(full);
      } else {
        const bytes = await readFile(full);
        out[rel] = `${info.size}:${createHash("sha256").update(bytes).digest("hex")}`;
      }
    }
  }

  await walk(root);
  return out;
}

async function seedLegacyManifestAndStaleState(
  root: string,
  layout: ReturnType<typeof getInstallLayoutPaths>,
) {
  const legacy = {
    channel: "binary",
    version: "1.0.0",
    binPath: layout.launcherPath,
    versionPath: versionBinaryPath(layout, "1.0.0"),
    dlBase: "https://example.test/releases",
    installedAt: "2026-01-01T00:00:00.000Z",
    layout: "versioned",
  };
  await writeFile(join(layout.configDir, "install.json"), `${JSON.stringify(legacy, null, 2)}\n`);

  const versionPath = versionBinaryPath(layout, "1.0.0");
  await mkdir(join(layout.versionsDir, "1.0.0"), { recursive: true });
  await writeFile(versionPath, "BINARY-1.0.0");
  await writeInstalledVersionMetadata(layout, {
    schemaVersion: 1,
    version: "1.0.0",
    target: "linux-x64",
    artifactName: "kunai-linux-x64",
    artifactSha256: createHash("sha256").update("BINARY-1.0.0").digest("hex"),
    sizeBytes: Buffer.byteLength("BINARY-1.0.0"),
    sourceUrl: "https://example.test/v1.0.0/kunai-linux-x64",
    verification: "release-checksum",
    installedAt: "2026-01-01T00:00:00.000Z",
  });

  await writeFile(
    join(layout.locksDir, "1.0.0.lock"),
    `${JSON.stringify({
      pid: 2_147_483_646,
      version: "1.0.0",
      execPath: versionPath,
      acquiredAt: "2020-01-01T00:00:00.000Z",
    })}\n`,
  );

  await beginInstallTransaction(layout, {
    kind: "upgrade",
    version: "2.0.0",
    pid: 2_147_483_645,
    startedAt: "2020-01-01T00:00:00.000Z",
    stagingDir: join(layout.stagingRoot, "2.0.0"),
  });

  await mkdir(join(layout.stagingRoot, "2.0.0"), { recursive: true });
  await writeFile(join(layout.stagingRoot, "2.0.0", "partial.bin"), "partial");

  await writeFile(join(root, "bin", LAUNCHER_NAME), "launcher-stub");
}

describe("buildDoctorReport", () => {
  test("doctor does not migrate or clean", async () => {
    const { root, layout } = await makeRoot();
    await seedLegacyManifestAndStaleState(root, layout);
    const before = await snapshotTree(root);

    await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: process.platform === "win32" ? "win32" : "linux",
      fileExists: existsSync,
      probeCapabilities: async () => emptyCapabilities(),
    });

    expect(await snapshotTree(root)).toEqual(before);

    const manifestRaw = await readFile(join(layout.configDir, "install.json"), "utf8");
    expect(JSON.parse(manifestRaw)).toMatchObject({ channel: "binary", version: "1.0.0" });
    expect(await readdir(layout.locksDir)).toContain("1.0.0.lock");
    expect((await readdir(layout.transactionsDir)).length).toBeGreaterThan(0);
    expect(await Bun.file(join(layout.stagingRoot, "2.0.0", "partial.bin")).exists()).toBe(true);
  });

  test("report includes executable, PATH, manifest, versions, locks, transactions, platform, deps", async () => {
    const { root, layout } = await makeRoot();
    await seedLegacyManifestAndStaleState(root, layout);

    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: process.platform === "win32" ? "win32" : "linux",
      fileExists: existsSync,
      probeCapabilities: async () =>
        emptyCapabilities({
          mpv: false,
          issues: [
            {
              id: "mpv-missing",
              severity: "degraded",
              message: "mpv not found — required for playback (shell still available).",
              install: { arch: "sudo pacman -S mpv" },
              remediation: ["Arch    sudo pacman -S mpv"],
            },
          ],
        }),
    });

    expect(report.schemaVersion).toBe(1);
    expect(report.generatedAt).toBe(FIXED_DATE);
    expect(report.runningExecutable).toEqual({
      path: layout.launcherPath,
      version: "1.0.0",
    });
    expect(report.pathCandidates.length).toBeGreaterThanOrEqual(1);
    expect(report.pathCandidates[0]?.winner).toBe(true);
    expect(report.manifest).toMatchObject({
      status: "loaded",
      needsMigration: true,
    });
    expect(report.launcher.path).toBe(layout.launcherPath);
    expect(report.versions.some((v) => v.version === "1.0.0")).toBe(true);
    expect(report.locks.some((l) => l.version === "1.0.0" && l.inspection.status === "stale")).toBe(
      true,
    );
    expect(report.transactions.length).toBeGreaterThan(0);
    expect(report.platform.os).toBeDefined();
    expect(report.dependencies.mpv).toBe(false);
    expect(report.findings.some((f) => f.code === "legacy-manifest-needs-migration")).toBe(true);
    expect(report.findings.some((f) => f.code === "stale-lock")).toBe(true);
    expect(report.findings.some((f) => f.code === "abandoned-transaction")).toBe(true);
    expect(report.findings.some((f) => f.code === "mpv-missing")).toBe(true);
    expect(report.findings.every((f) => Array.isArray(f.remediation))).toBe(true);

    const text = formatDoctorReportText(report);
    expect(text).toContain(layout.launcherPath);
    expect(text).toContain("PATH candidates");
    expect(text).toContain("Manifest");
    expect(text).toContain("1.0.0");
    expect(text).toContain("Remediation");
  });

  test("text findings print errors before warnings and info metadata", async () => {
    const { root, layout } = await makeRoot();
    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: "linux",
      fileExists: existsSync,
      probeCapabilities: async () => emptyCapabilities(),
    });
    const ordered = formatDoctorReportText({
      ...report,
      findings: [
        { severity: "info", code: "metadata", message: "metadata", remediation: [] },
        { severity: "warning", code: "warning", message: "warning", remediation: [] },
        { severity: "error", code: "fatal", message: "fatal", remediation: [] },
      ],
    });

    expect(ordered.indexOf("[error] fatal")).toBeLessThan(ordered.indexOf("[warning] warning"));
    expect(ordered.indexOf("[warning] warning")).toBeLessThan(ordered.indexOf("[info] metadata"));
  });

  test("missing-mpv text names the gap once and keeps remediation labels unglued", async () => {
    // KIT-82: a dedicated console.error plus the finding used to print
    // "mpv not found" twice, and padEnd(8) glued "openSUSE" onto "sudo zypper".
    // Doctor's text path is this formatter; the labels must come from the same
    // helper the shell and setup screen use so a pad regression cannot hide in
    // a hand-written remediation string.
    const { root, layout } = await makeRoot();
    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: "linux",
      fileExists: existsSync,
      probeCapabilities: async () =>
        emptyCapabilities({
          mpv: false,
          issues: [
            {
              id: "mpv-missing",
              severity: "degraded",
              message: "mpv not found — required for playback (shell still available).",
              install: MPV_INSTALL,
              remediation: [...buildRemediationLines(MPV_INSTALL)],
            },
          ],
        }),
    });

    const text = formatDoctorReportText(report);
    expect(text.match(/mpv not found/g)).toEqual(["mpv not found"]);
    expect(text).not.toContain("openSUSEsudo");
    expect(text).toMatch(/openSUSE\s+sudo zypper install mpv/);
  });

  test("doctor text reports the cached hardware decode probe and mpv-absent skip", async () => {
    const { root, layout } = await makeRoot();
    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: "linux",
      fileExists: existsSync,
      mpvHwdecMode: "auto",
      probeCapabilities: async () =>
        emptyCapabilities({
          mpvHardwareAccel: {
            ...emptyMpvHardwareAccelProbe("hardware"),
            probed: true,
            autoSafeOk: true,
            autoSafeDriver: "nvdec-copy",
            drivers: ["vaapi", "nvdec"],
            probedAt: 1,
            fromCache: true,
          },
        }),
    });
    expect(formatDoctorReportText(report)).toContain(
      "mpv-hwdec=auto · passes --hwdec=auto-safe · probe: auto-safe ok (nvdec-copy) · cached · help lists vaapi, nvdec",
    );

    const missing = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: "linux",
      fileExists: existsSync,
      probeCapabilities: async () =>
        emptyCapabilities({
          mpv: false,
          mpvHardwareAccel: emptyMpvHardwareAccelProbe("mpv-not-found"),
        }),
    });
    expect(formatDoctorReportText(missing)).toContain(
      "mpv-hwdec=mpv-default · passes no --hwdec flag · probe: skipped — mpv not found",
    );
  });

  test("does not report an mpv hwdec flag for VLC or Android playback", async () => {
    const { root, layout } = await makeRoot();
    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: "linux",
      fileExists: existsSync,
      playerChoice: "vlc",
      mpvHwdecMode: "off",
      probeCapabilities: async () =>
        emptyCapabilities({
          mpv: true,
          mpvRequired: false,
          vlc: true,
          vlcRequired: true,
          mpvHardwareAccel: emptyMpvHardwareAccelProbe("not-probed"),
        }),
    });

    expect(report.playback).toMatchObject({
      playerKind: "managed-vlc",
      mpvHwdec: "off",
      mpvHwdecEmitted: null,
    });
    const text = formatDoctorReportText(report);
    expect(text).toContain(
      "mpv-hwdec=off · not applicable to managed-vlc playback · probe: not probed yet",
    );
    expect(text).not.toContain("passes --hwdec=no");

    const android = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: "linux",
      fileExists: existsSync,
      playerMode: { kind: "android-handoff", target: "chooser" },
      mpvHwdecMode: "off",
      probeCapabilities: async () => emptyCapabilities(),
    });
    expect(android.playback).toMatchObject({
      playerKind: "android-handoff",
      mpvHwdec: "off",
      mpvHwdecEmitted: null,
    });
    expect(formatDoctorReportText(android)).toContain(
      "mpv-hwdec=off · not applicable to android-handoff playback",
    );
  });

  test("treats curl helper execution failure as an error finding", async () => {
    const { root, layout } = await makeRoot();
    await seedLegacyManifestAndStaleState(root, layout);

    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: process.platform === "win32" ? "win32" : "linux",
      fileExists: existsSync,
      probeCapabilities: async () =>
        emptyCapabilities({
          issues: [
            {
              id: "curl-invocation-failed",
              severity: "degraded",
              message:
                "Resolved curl invocation failed to execute (C:\\tools\\curl-impersonate.exe).",
              install: { fallback: "https://github.com/lexiforest/curl-impersonate/releases" },
              remediation: ["Re-run `kunai --setup` to repair Kunai-managed curl-impersonate."],
            },
          ],
        }),
    });

    const finding = report.findings.find(
      (candidate) => candidate.code === "curl-invocation-failed",
    );
    expect(finding?.severity).toBe("error");
  });

  test("an invalid manifest remediates at the configured config dir, not a hardcoded default", async () => {
    const { layout } = await makeRoot();
    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: "/tmp/kunai", version: "9.9.9" },
      pathValue: "",
      platform: process.platform,
      fileExists: () => false,
      probeCapabilities: async () => emptyCapabilities(),
      inspectManifest: async () => ({
        status: "invalid",
        reason: "invalid-json",
      }),
    });
    const finding = report.findings.find((f) => f.code === "invalid-manifest");
    expect(finding?.severity).toBe("error");
    // Under a profile the manifest lives at <profile>/config — the remediation
    // must name that path, never the platform default.
    expect(finding?.remediation[0]).toContain(join(layout.configDir, "install.json"));
  });

  test("text formatting includes remediations for error findings", async () => {
    const { layout } = await makeRoot();
    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: "/tmp/kunai", version: "9.9.9" },
      pathValue: "",
      platform: "linux",
      fileExists: () => false,
      probeCapabilities: async () => emptyCapabilities(),
      inspectManifest: async () => ({
        status: "loaded",
        needsMigration: false,
        manifest: {
          schemaVersion: 2,
          method: "binary",
          activeVersion: "9.9.9",
          preferredChannel: "stable",
          launcherPath: layout.launcherPath,
          versionedPath: versionBinaryPath(layout, "9.9.9"),
          managedPaths: [layout.dataDir, layout.cacheDir],
          downloadBaseUrl: "https://example.test/releases",
          installedAt: FIXED_DATE,
          updatedAt: FIXED_DATE,
        },
      }),
    });

    expect(
      report.findings.some((f) => f.severity === "error" && f.code === "missing-version-binary"),
    ).toBe(true);
    const text = formatDoctorReportText(report);
    expect(text).toContain("missing-version-binary");
    expect(text).toMatch(/Remediation|kunai upgrade/);
  });

  test("checksum failures point to the force-install repair path", async () => {
    const { root, layout } = await makeRoot();
    await seedLegacyManifestAndStaleState(root, layout);
    await writeFile(versionBinaryPath(layout, "1.0.0"), "CORRUPTED-BINARY");

    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: process.platform === "win32" ? "win32" : "linux",
      fileExists: existsSync,
      probeCapabilities: async () => emptyCapabilities(),
    });

    const finding = report.findings.find(
      (candidate) =>
        candidate.code === "version-checksum-mismatch" ||
        candidate.code === "version-size-mismatch",
    );
    expect(finding?.remediation).toContain(
      "Re-run `kunai install --force` to redownload and reverify.",
    );
  });
});

describe("storage writability", () => {
  async function reportWithStorage(
    storage: Awaited<ReturnType<typeof buildDoctorReport>>["storage"],
  ) {
    const root = await mkdtemp(join(tmpdir(), "kunai-doctor-storage-"));
    made.push(root);
    const layout = getInstallLayoutPaths({
      dataDir: join(root, "data"),
      cacheDir: join(root, "cache"),
      configDir: join(root, "config"),
      launcherPath: join(root, "bin", LAUNCHER_NAME),
    });
    return await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: process.platform === "win32" ? "win32" : "linux",
      fileExists: existsSync,
      probeCapabilities: async () => emptyCapabilities(),
      probeStorage: async () => storage,
    });
  }

  test("raises an error finding for a directory Kunai cannot write to", async () => {
    const report = await reportWithStorage([
      { label: "config", path: "/etc/kunai", exists: true, writable: false },
      { label: "data", path: "/var/kunai", exists: true, writable: true },
      { label: "cache", path: "/var/cache/kunai", exists: true, writable: true },
    ]);

    const finding = report.findings.find((c) => c.code === "storage-not-writable-config");
    expect(finding?.severity).toBe("error");
    expect(finding?.message).toContain("/etc/kunai");
    // sudo on a first run is the usual cause and the least obvious to the user.
    expect(finding?.remediation.join(" ")).toContain("sudo");
  });

  test("distinguishes an unwritable parent from an unwritable directory", async () => {
    const report = await reportWithStorage([
      { label: "config", path: "/readonly/kunai", exists: false, writable: false },
      { label: "data", path: "/var/kunai", exists: true, writable: true },
      { label: "cache", path: "/var/cache/kunai", exists: true, writable: true },
    ]);

    const finding = report.findings.find((c) => c.code === "storage-not-writable-config");
    expect(finding?.remediation[0]).toContain("parent directory is not writable");
  });

  test("stays silent when every directory is writable", async () => {
    const report = await reportWithStorage([
      { label: "config", path: "/c", exists: true, writable: true },
      { label: "data", path: "/d", exists: true, writable: true },
      { label: "cache", path: "/e", exists: true, writable: true },
    ]);

    expect(report.findings.filter((c) => c.code.startsWith("storage-not-writable"))).toEqual([]);
  });

  test("reports storage state in the text output", async () => {
    const report = await reportWithStorage([
      { label: "config", path: "/etc/kunai", exists: true, writable: false },
      { label: "data", path: "/var/kunai", exists: true, writable: true },
      { label: "cache", path: "/var/cache/kunai", exists: false, writable: true },
    ]);

    const text = formatDoctorReportText(report);
    expect(text).toContain("Storage");
    expect(text).toContain("config: /etc/kunai (NOT WRITABLE)");
    expect(text).toContain("data: /var/kunai (writable)");
    expect(text).toContain("cache: /var/cache/kunai (writable, missing)");
  });

  test("probes the layout it was given, not the machine's real directories", async () => {
    // Regression: the probe re-derived paths from getKunaiPaths(), so it
    // reached past the caller's layout to the real user profile. That made the
    // report depend on the machine running it — and turned every doctor test
    // red on a CI runner whose home directory is not writable.
    const root = await mkdtemp(join(tmpdir(), "kunai-doctor-layout-"));
    made.push(root);
    const layout = getInstallLayoutPaths({
      dataDir: join(root, "data"),
      cacheDir: join(root, "cache"),
      configDir: join(root, "config"),
      launcherPath: join(root, "bin", LAUNCHER_NAME),
    });

    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: "",
      platform: process.platform === "win32" ? "win32" : "linux",
      fileExists: existsSync,
      probeCapabilities: async () => emptyCapabilities(),
    });

    for (const store of report.storage) {
      expect(store.path.startsWith(root)).toBe(true);
    }
    expect(report.storage.map((s) => s.path)).toEqual([
      layout.configDir,
      layout.dataDir,
      layout.cacheDir,
    ]);
  });

  test("a fresh nested profile can be created, but a file cannot serve as a directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "kunai-doctor-fresh-"));
    made.push(root);
    const missing = join(root, "new", "profile");
    const file = join(root, "file");
    await writeFile(file, "keep");
    const layout = getInstallLayoutPaths({
      configDir: join(missing, "config"),
      dataDir: join(file, "data"),
      cacheDir: file,
      launcherPath: join(root, "bin", LAUNCHER_NAME),
    });
    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: "",
      fileExists: existsSync,
      probeCapabilities: async () => emptyCapabilities(),
    });
    expect(report.storage.map(({ label, exists, writable }) => [label, exists, writable])).toEqual([
      ["config", false, true],
      ["data", false, false],
      ["cache", true, false],
    ]);
    expect(await readdir(root)).toEqual(["file"]);
    expect(await readFile(file, "utf8")).toBe("keep");
  });

  test("the real probe reports a writable temp directory", async () => {
    // Exercises the default (non-injected) probe against a directory that
    // genuinely exists, so the access() path itself is covered.
    const report = await buildDoctorReport({
      now: () => FIXED_DATE,
      runningExecutable: { path: "/tmp/kunai", version: "1.0.0" },
      pathValue: "",
      platform: process.platform === "win32" ? "win32" : "linux",
      fileExists: () => false,
      probeCapabilities: async () => emptyCapabilities(),
    });
    expect(report.storage.map((s) => s.label).sort()).toEqual(["cache", "config", "data"]);
  });
});

describe("buildDoctorReport on Android", () => {
  const TERMUX_ENV = {
    TERMUX_VERSION: "0.118.1",
    PREFIX: "/data/data/com.termux/files/usr",
  };

  async function reportFor(input: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly launchers: readonly string[];
    readonly installedPlayers?: { readonly mpv: boolean; readonly vlc: boolean };
  }) {
    const { root, layout } = await makeRoot();
    const asked: unknown[] = [];
    const report = await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: "linux",
      fileExists: existsSync,
      env: input.env,
      installedPlayers: input.installedPlayers,
      androidIntentRuntime: {
        which: (command) => (input.launchers.includes(command) ? `/usr/bin/${command}` : null),
      },
      probeCapabilities: async (options) => {
        asked.push(options.playerMode);
        return emptyCapabilities();
      },
    });
    return { report, asked };
  }

  test("a phone install is not broken for lacking desktop mpv", async () => {
    const android = await reportFor({ env: TERMUX_ENV, launchers: ["termux-am"] });
    expect(android.asked).toEqual([{ kind: "android-handoff", target: "chooser" }]);
    const desktop = await reportFor({
      env: {},
      launchers: [],
      installedPlayers: { mpv: true, vlc: false },
    });
    expect(desktop.asked).toEqual([{ kind: "managed-mpv" }]);
  });

  test("auto on a VLC-only desktop probes VLC, not mpv, as the required player", async () => {
    const { root, layout } = await makeRoot();
    const asked: unknown[] = [];
    await buildDoctorReport({
      layout,
      now: () => FIXED_DATE,
      runningExecutable: { path: layout.launcherPath, version: "1.0.0" },
      pathValue: join(root, "bin"),
      platform: "linux",
      fileExists: existsSync,
      env: {},
      playerChoice: "auto",
      installedPlayers: { mpv: false, vlc: true },
      probeCapabilities: async (options) => {
        asked.push(options.playerMode);
        return emptyCapabilities({ mpv: false, vlc: true, mpvRequired: false, vlcRequired: true });
      },
    });

    expect(asked).toEqual([{ kind: "managed-vlc" }]);
  });

  test("reports the player handoff launcher when one exists", async () => {
    const { report } = await reportFor({ env: TERMUX_ENV, launchers: ["termux-am"] });
    expect(report.findings).toContainEqual(
      expect.objectContaining({ severity: "info", code: "android-player-handoff" }),
    );
  });

  test("warns, with the install step, when nothing can hand a video to a player", async () => {
    const { report } = await reportFor({ env: TERMUX_ENV, launchers: [] });
    const finding = report.findings.find((f) => f.code === "android-player-handoff-missing");
    expect(finding?.severity).toBe("warning");
    expect(finding?.remediation).toContain("pkg install termux-am");
  });

  test("desktop doctor says nothing about Android", async () => {
    const { report } = await reportFor({ env: {}, launchers: [] });
    expect(report.findings.some((f) => f.code.startsWith("android-player-handoff"))).toBe(false);
  });
});
