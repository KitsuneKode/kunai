/** Shared by the two install.ps1 suites; they are separate files so they can run side by side. */
import { describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { InstallManifest } from "@/services/update/install-manifest";
import { verifyStoredVersion } from "@/services/update/native-installer/version-metadata";
import { RELEASE_BINARY_TARGETS } from "@/services/update/platform-assets";

import { windowsShellEnvDefaults, withSyntheticWindowsPayload } from "./installer-script-harness";

export const REPO_ROOT = join(import.meta.dirname, "../../../../..");
export const INSTALL_PS1 = join(REPO_ROOT, "install.ps1");
export const PWSH_PATH = Bun.which("pwsh") ?? "pwsh";

export function readInstallerManifest(configDir: string): InstallManifest {
  return JSON.parse(readFileSync(join(configDir, "install.json"), "utf8"));
}

export async function readInstallerVersionMetadata(dataDir: string, version: string) {
  const result = await verifyStoredVersion(
    { versionsDir: join(dataDir, "versions"), binaryFileName: "kunai.exe" },
    version,
  );
  if (result.status !== "verified") {
    throw new Error(`Installer wrote invalid ${version} metadata: ${result.detail}`);
  }
  return result.metadata;
}

export function impossibleProcessStartId(): string {
  if (process.platform === "win32") return "windows-ticks:0";
  if (process.platform === "darwin") return "darwin-ps:impossible";
  return "linux-proc:0";
}

/**
 * A hang guard for real installer subprocesses, not a timing assertion. The
 * Bash harness failed a release gate on its shorter guard while two concurrent
 * installers were still downloading; only a genuinely stuck installer should
 * ever reach this.
 */
export async function waitForPaths(paths: readonly string[]): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (paths.some((path) => !existsSync(path))) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${paths.join(", ")}`);
    // sleep-allow: waits for a real PowerShell child to spawn
    await Bun.sleep(10);
  }
}

export function pwshAvailable(): boolean {
  const result = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"], {
    encoding: "utf8",
  });
  return result.status === 0;
}

export const describePwsh = pwshAvailable() ? describe : describe.skip;

// Tests that do not build their own sandbox still need install.ps1's Windows
// default directories to resolve. Rooted in the OS temp dir so a stray write
// under Linux pwsh lands somewhere disposable rather than in the repo.
export const DEFAULT_SHELL_ROOT = join(tmpdir(), "kunai-pwsh-default-env");
export const DEFAULT_SHELL_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  ...windowsShellEnvDefaults(DEFAULT_SHELL_ROOT),
};

export function runInstallPs1(
  args: string[],
  env: NodeJS.ProcessEnv = DEFAULT_SHELL_ENV,
): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  return spawnSync("pwsh", ["-NoProfile", "-File", INSTALL_PS1, ...args], {
    encoding: "utf8",
    env,
  });
}

export function runActivationProtocolProbe(body: string): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const root = mkdtempSync(join(tmpdir(), "kunai-pwsh-activation-probe-"));
  const probePath = join(root, "probe.ps1");
  const source = readFileSync(INSTALL_PS1, "utf8");
  const protocolEnd = source.indexOf("function New-LauncherSnapshot");
  if (protocolEnd < 0) throw new Error("Could not isolate install.ps1 activation protocol");
  writeFileSync(probePath, `${source.slice(0, protocolEnd)}\n${body}\n`);
  try {
    return spawnSync("pwsh", ["-NoProfile", "-File", probePath], {
      encoding: "utf8",
      env: (() => {
        const env: NodeJS.ProcessEnv = {
          ...DEFAULT_SHELL_ENV,
          // The probe overrides KUNAI_DATA_DIR to a throwaway path, which a
          // dedicated profile only accepts when it names the derived dir —
          // these protocol probes pin the account-wide layout instead.
          KUNAI_DATA_DIR: join(root, "data"),
        };
        delete env.KUNAI_CONFIG_DIR;
        return env;
      })(),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function installPwshCommandShim(
  root: string,
  name: string,
  contents: { unix: string; windows: string },
): void {
  if (process.platform === "win32") {
    writeFileSync(join(root, `${name}.cmd`), contents.windows);
    return;
  }
  writeFileSync(join(root, name), contents.unix, { mode: 0o755 });
}

/**
 * Keep the installer's own patience inside the test's.
 *
 * `install.ps1` defaults to a 300 second download budget, three attempts, and a
 * one-second backoff — fifteen times the 20 second budget `test:integration`
 * gives a whole test. So one transient hiccup on a slow runner has the
 * installer still waiting politely while the harness kills the test, and the
 * failure reads as "timed out after 20000ms" with nothing to act on. That is
 * what took the Windows job red on a commit whose diff was Markdown only.
 *
 * A few tests already set these by hand to exercise retry and timeout paths;
 * spreading the caller's env last keeps those overrides winning.
 */
export const BOUNDED_DOWNLOAD_ENV = {
  KUNAI_DOWNLOAD_TOTAL_SECONDS: "8",
  KUNAI_DOWNLOAD_MAX_ATTEMPTS: "2",
  KUNAI_DOWNLOAD_RETRY_BASE_MS: "50",
} as const;

/** Async so Bun.serve can answer while the installer runs (spawnSync deadlocks the fixture). */
export async function runInstallPs1Async(
  args: string[],
  env: NodeJS.ProcessEnv = DEFAULT_SHELL_ENV,
  cwd?: string,
  startupCheck: "synthetic" | "native" = "synthetic",
): Promise<{ status: number; stdout: string; stderr: string }> {
  const fixtureDir =
    process.platform === "win32" && startupCheck === "synthetic"
      ? mkdtempSync(join(tmpdir(), "kunai-synthetic-installer-"))
      : undefined;
  const installer = fixtureDir ? join(fixtureDir, "install.ps1") : INSTALL_PS1;
  try {
    if (fixtureDir) {
      writeFileSync(installer, withSyntheticWindowsPayload(readFileSync(INSTALL_PS1, "utf8")));
    }
    const proc = Bun.spawn(["pwsh", "-NoProfile", "-File", installer, ...args], {
      cwd,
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
  } finally {
    if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true });
  }
}

export function hostWindowsAsset(): string {
  return process.arch === "arm64" ? "kunai-windows-arm64.exe" : "kunai-windows-x64.exe";
}

export function hostWindowsTarget() {
  const asset = hostWindowsAsset();
  const target = RELEASE_BINARY_TARGETS.find((candidate) => candidate.out === asset);
  if (!target) throw new Error(`Missing release target for ${asset}`);
  return target;
}
