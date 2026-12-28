import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

import type { InstallManifest } from "@/services/update/install-manifest";
import { verifyStoredVersion } from "@/services/update/native-installer/version-metadata";
import { RELEASE_BINARY_TARGETS } from "@/services/update/platform-assets";
import { getKunaiPaths } from "@kunai/storage";

import {
  createReleaseArchive,
  createZstdReleaseArchive,
} from "../../scripts/build-release-archives";
import { describePosixOnly as describe } from "../helpers/platform-gates";
import {
  createInstallerSandbox,
  hostInstallShAsset,
  installCommandShim,
  profileOnlyInstallerEnv,
  seedActivationLock,
  seedLifecycleLock,
  withCommandPath,
  withoutKunaiPathOverrides,
  withReleaseFixture,
  type ReleaseFixtureRoute,
} from "./helpers/installer-script-harness";

const REPO_ROOT = join(import.meta.dirname, "../../../..");
const INSTALL_SH = join(REPO_ROOT, "install.sh");

function readInstallerManifest(configDir: string): InstallManifest {
  return JSON.parse(readFileSync(join(configDir, "install.json"), "utf8"));
}

// The platform-default layout install.sh uses when KUNAI_CONFIG_DIR is unset —
// XDG on Linux, ~/Library/Application Support on macOS. Never spell either
// literally in a test that runs on both CI hosts.
function defaultInstallShPaths(
  env: NodeJS.ProcessEnv,
  platform: "linux" | "darwin" = process.platform === "darwin" ? "darwin" : "linux",
) {
  return getKunaiPaths({ platform, env: { ...env, KUNAI_CONFIG_DIR: undefined } });
}

async function readInstallerVersionMetadata(dataDir: string, version: string) {
  const result = await verifyStoredVersion(
    { versionsDir: join(dataDir, "versions"), binaryFileName: "kunai" },
    version,
  );
  if (result.status !== "verified") {
    throw new Error(`Installer wrote invalid ${version} metadata: ${result.detail}`);
  }
  return result.metadata;
}

function quoteShellArgument(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function hostInstallShTarget() {
  const asset = hostInstallShAsset();
  const target = RELEASE_BINARY_TARGETS.find((candidate) => candidate.out === asset);
  if (!target) throw new Error(`Missing release target for ${asset}`);
  return target;
}

function rewriteTarHeader(archive: Uint8Array, mutate: (header: Uint8Array) => void): Uint8Array {
  const tar = new Uint8Array(gunzipSync(archive));
  const header = tar.subarray(0, 512);
  mutate(header);
  header.fill(0x20, 148, 156);
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.set(new TextEncoder().encode(`${sum.toString(8).padStart(6, "0")}\0 `), 148);
  return new Uint8Array(gzipSync(tar));
}

function duplicateTarMember(archive: Uint8Array, bodyLength: number): Uint8Array {
  const tar = new Uint8Array(gunzipSync(archive));
  const memberLength = 512 + Math.ceil(bodyLength / 512) * 512;
  const output = new Uint8Array(memberLength * 2 + 1_024);
  output.set(tar.subarray(0, memberLength), 0);
  output.set(tar.subarray(0, memberLength), memberLength);
  return new Uint8Array(gzipSync(output));
}

function addNewlineTarPadding(archive: Uint8Array, bodyLength: number): Uint8Array {
  const tar = new Uint8Array(gunzipSync(archive));
  tar[512 + bodyLength] = 0x0a;
  return new Uint8Array(gzipSync(tar));
}

function invalidTarArchive(
  kind:
    | "absolute"
    | "corrupt"
    | "extra"
    | "gzip-crc"
    | "hardlink"
    | "missing"
    | "newline-padding"
    | "symlink"
    | "traversal"
    | "wrong",
  canonical: Uint8Array,
  bodyLength: number,
): Uint8Array {
  if (kind === "corrupt") return new TextEncoder().encode("not-a-gzip-archive");
  if (kind === "gzip-crc") {
    const output = new Uint8Array(canonical);
    output[output.length - 8] = (output[output.length - 8] ?? 0) ^ 1;
    return output;
  }
  if (kind === "extra") return duplicateTarMember(canonical, bodyLength);
  if (kind === "missing") return new Uint8Array(gzipSync(new Uint8Array(1_024)));
  if (kind === "newline-padding") return addNewlineTarPadding(canonical, bodyLength);
  return rewriteTarHeader(canonical, (header) => {
    if (kind === "symlink" || kind === "hardlink") {
      header[156] = (kind === "symlink" ? "2" : "1").charCodeAt(0);
      return;
    }
    const name =
      kind === "absolute" ? "/tmp/kunai" : kind === "traversal" ? "../kunai" : "wrong-binary";
    header.fill(0, 0, 100);
    header.set(new TextEncoder().encode(name), 0);
  });
}

/**
 * A hang guard for real installer subprocesses, not a timing assertion: the
 * release-gate runner took over five seconds to get two concurrent installers
 * through download and verification, and the guard failed the release. Only a
 * genuinely stuck installer should ever reach this.
 */
async function waitForPaths(paths: readonly string[]): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (paths.some((path) => !existsSync(path))) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${paths.join(", ")}`);
    // sleep-allow: waits for a real installer child
    await Bun.sleep(10);
  }
}

function runInstallSh(
  args: string[],
  env: NodeJS.ProcessEnv,
): { status: number | null; stdout: string; stderr: string } {
  return spawnSync("bash", [INSTALL_SH, ...args], { encoding: "utf8", env });
}

/** Async so Bun.serve can answer while the installer runs (spawnSync deadlocks the fixture). */
async function runInstallShAsync(
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ status: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["bash", INSTALL_SH, ...args], {
    env,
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
 * Long enough that only a non-terminating installer can exceed it.
 *
 * Wall-clock budgets in this file bound whether a run *finishes*, never how
 * fast it is — a CI runner's speed is not a contract.
 */
const ACTIVATION_TERMINATION_BUDGET_MS = 5_000;

async function runInstallShWithin(
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<{ status: number; stdout: string; stderr: string } | null> {
  const proc = Bun.spawn(["bash", INSTALL_SH, ...args], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const output = Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]).then(([stdout, stderr, status]) => ({ status, stdout, stderr }));
  // sleep-allow: waits for a real installer child
  const result = await Promise.race([output, Bun.sleep(timeoutMs).then(() => null)]);
  if (result === null) {
    proc.kill();
    await proc.exited;
  }
  return result;
}

type DarwinSysctlFixture = "missing" | "failing" | "0" | "1" | "unexpected";

function runInstallShForDarwin(
  machine: "arm64" | "x86_64",
  sysctlFixture?: DarwinSysctlFixture,
): { status: number | null; stdout: string; stderr: string } {
  const sandbox = createInstallerSandbox(`install-sh-darwin-${machine}`);
  try {
    const shimDir = join(sandbox.root, "shims");
    mkdirSync(shimDir, { recursive: true });
    installCommandShim(
      shimDir,
      "uname",
      `#!/bin/sh\nif [ "$1" = "-s" ]; then echo Darwin; else echo ${machine}; fi\n`,
    );
    if (sysctlFixture === "failing") {
      installCommandShim(shimDir, "sysctl", "#!/bin/sh\nexit 2\n");
    } else if (sysctlFixture !== undefined && sysctlFixture !== "missing") {
      installCommandShim(shimDir, "sysctl", `#!/bin/sh\necho ${sysctlFixture}\n`);
    }

    let path = `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`;
    if (sysctlFixture === "missing") {
      installCommandShim(shimDir, "bash", '#!/bin/sh\nexec /bin/bash "$@"\n');
      installCommandShim(shimDir, "cat", '#!/bin/sh\nexec /bin/cat "$@"\n');
      path = shimDir;
    }

    return runInstallSh(["--dry-run", "--yes", "--skip-deps", "--version", "9.8.7"], {
      ...sandbox.env,
      PATH: path,
    });
  } finally {
    sandbox.cleanup();
  }
}

function runInstallShForAndroid(machine: "aarch64" | "x86_64"): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const sandbox = createInstallerSandbox(`install-sh-android-${machine}`);
  try {
    const shimDir = join(sandbox.root, "shims");
    const termuxPrefix = join(sandbox.root, "termux-prefix");
    mkdirSync(shimDir, { recursive: true });
    mkdirSync(termuxPrefix, { recursive: true });
    installCommandShim(
      shimDir,
      "uname",
      `#!/bin/sh\nif [ "\${1:-}" = "-s" ]; then echo Linux; else echo ${machine}; fi\n`,
    );

    const androidEnv = { ...sandbox.env };
    delete androidEnv.KUNAI_BIN_DIR;
    // A profile root would route the launcher to <root>/bin by design; this
    // scenario pins the no-override Termux layout, where $PREFIX/bin wins.
    delete androidEnv.KUNAI_CONFIG_DIR;
    return runInstallSh(["--dry-run", "--yes", "--skip-deps", "--version", "9.8.7"], {
      ...androidEnv,
      PATH: `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`,
      PREFIX: termuxPrefix,
      TERMUX_VERSION: "0.118.3",
    });
  } finally {
    sandbox.cleanup();
  }
}

test.skipIf(process.platform === "win32")(
  "install.sh keeps the percentage visible when byte counts grow",
  () => {
    const source = readFileSync(INSTALL_SH, "utf8");
    const script = [
      "set -eu",
      source.match(/^human_bytes\(\) \{[\s\S]*?^\}/m)?.[0],
      source.match(/^render_download_progress\(\) \{[\s\S]*?^\}/m)?.[0],
      "COLUMNS=80",
      "render_download_progress kunai-linux-x64.tar.gz 1024000 1024000 1",
      "COLUMNS=48",
      "render_download_progress kunai-linux-x64.tar.gz 512000 1024000 1 0",
    ].join("\n");
    const result = spawnSync("bash", ["-c", script], { encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    const [, full, compact] = result.stdout.split("\r");
    expect(full?.trimEnd()).toEndWith("100%");
    expect(compact?.trimEnd()).toEndWith("50%");
  },
);

describe("install.sh dry-run", () => {
  test.each([
    ["aarch64", "android-arm64-bionic", "kunai-android-arm64.tar.gz"],
    ["x86_64", "android-x64-bionic", "kunai-android-x64.tar.gz"],
  ] as const)("selects the Android Bionic archive for Termux %s", (machine, target, archive) => {
    const result = runInstallShForAndroid(machine);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`Detected native target: ${target}`);
    expect(result.stdout).toContain(archive);
    expect(result.stdout).toMatch(/termux-prefix\/bin\/kunai/);
    expect(result.stdout).toContain("VLC");
    expect(result.stdout).toContain("mpv-android");
    expect(result.stdout).toContain("termux-am");
    expect(result.stdout).not.toContain("sudo apt");
    expect(result.stdout).not.toContain("sudo pacman");
  });

  test("prints the binary install plan without downloading", () => {
    const sandbox = createInstallerSandbox("install-sh-dry-plan");
    try {
      // A KUNAI_BIN_DIR outside the profile is invalid while KUNAI_CONFIG_DIR
      // is set — this is a default-layout plan, so drop the profile override.
      const env: NodeJS.ProcessEnv = { ...sandbox.env, KUNAI_BIN_DIR: join(sandbox.root, "bin") };
      delete env.KUNAI_CONFIG_DIR;
      const result = spawnSync("bash", [INSTALL_SH, "--dry-run", "--yes"], {
        encoding: "utf8",
        env,
      });

      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Kunai installer");
      expect(result.stdout).toContain("Downloading kunai-");
      expect(result.stdout).toContain("versions/");
      expect(result.stdout).toContain("[dry-run]");
      expect(result.stdout).toContain("[dry-run] would install kunai");
      expect(result.stdout).not.toContain("Installed kunai");
      expect(result.stderr).toBe("");
    } finally {
      sandbox.cleanup();
    }
  });

  test("honors pinned --version in dry-run output", () => {
    const sandbox = createInstallerSandbox("install-sh-dry-pin");
    try {
      const env: NodeJS.ProcessEnv = { ...sandbox.env, KUNAI_BIN_DIR: join(sandbox.root, "bin") };
      delete env.KUNAI_CONFIG_DIR;
      const result = spawnSync("bash", [INSTALL_SH, "--dry-run", "--yes", "--version", "9.8.7"], {
        encoding: "utf8",
        env,
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("v9.8.7");
    } finally {
      sandbox.cleanup();
    }
  });

  test("dry-run is side-effect-free — creates no sandbox directories", () => {
    const sandbox = createInstallerSandbox("install-sh-dry");
    try {
      const result = runInstallSh(["--dry-run", "--yes", "--version", "9.8.7"], sandbox.env);
      expect(result.status).toBe(0);
      expect(existsSync(sandbox.binDir)).toBe(false);
      expect(existsSync(sandbox.dataDir)).toBe(false);
      expect(existsSync(sandbox.configDir)).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test.each([
    ["Linux", "linux" as const],
    ["Darwin", "darwin" as const],
  ])(
    "a %s default-layout dry run plans the platform dirs and writes nothing",
    (kernel, platform) => {
      const sandbox = createInstallerSandbox(`install-sh-default-${platform}`, {
        freshProfile: true,
      });
      try {
        const shimDir = join(sandbox.root, "shims");
        mkdirSync(shimDir, { recursive: true });
        installCommandShim(
          shimDir,
          "uname",
          `#!/bin/sh\nif [ "\${1:-}" = "-s" ]; then echo ${kernel}; else echo x86_64; fi\n`,
        );
        const env: NodeJS.ProcessEnv = {
          ...sandbox.env,
          PATH: `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`,
        };
        delete env.KUNAI_CONFIG_DIR;
        delete env.KUNAI_DATA_DIR;
        delete env.KUNAI_CACHE_DIR;
        delete env.KUNAI_BIN_DIR;
        const paths = defaultInstallShPaths(env, platform);
        const launcher = join(String(env.HOME), ".local", "bin", "kunai");

        const result = runInstallSh(
          ["--dry-run", "--yes", "--skip-deps", "--version", "9.8.7"],
          env,
        );
        expect(result.status, `${result.stdout}--ERR--${result.stderr}`).toBe(0);
        const out = `${result.stdout}${result.stderr}`;
        expect(out).toContain(join(paths.configDir, "install.json"));
        expect(out).toContain(join(paths.dataDir, "versions"));
        expect(out).toContain(launcher);
        expect(existsSync(paths.configDir)).toBe(false);
        expect(existsSync(paths.dataDir)).toBe(false);
        expect(existsSync(launcher)).toBe(false);
      } finally {
        sandbox.cleanup();
      }
    },
  );

  test("macOS defaults match runtime paths", () => {
    const sandbox = createInstallerSandbox("install-sh-darwin-paths");
    try {
      const shimDir = join(sandbox.root, "shims");
      mkdirSync(shimDir, { recursive: true });
      installCommandShim(
        shimDir,
        "uname",
        '#!/bin/sh\nif [ "$1" = "-s" ]; then echo Darwin; else echo arm64; fi\n',
      );

      const runtimePaths = getKunaiPaths({
        platform: "darwin",
        homeDir: sandbox.root,
        env: { TMPDIR: join(sandbox.root, "tmp") },
      });
      const env = withoutKunaiPathOverrides();
      env.HOME = sandbox.root;
      env.PATH = `${shimDir}${delimiter}${env.PATH ?? ""}`;

      const result = runInstallSh(["--dry-run", "--yes", "--skip-deps", "--version", "9.8.7"], env);

      expect(result.status).toBe(0);
      expect(result.stdout).toContain(`${runtimePaths.dataDir}/versions/9.8.7/kunai`);
      expect(result.stdout).toContain(`${runtimePaths.configDir}/install.json`);
    } finally {
      sandbox.cleanup();
    }
  });

  test("musl identification survives a nonzero ldd version exit", () => {
    const sandbox = createInstallerSandbox("install-sh-musl");
    try {
      installCommandShim(
        sandbox.root,
        "uname",
        '#!/bin/sh\nif [ "$1" = "-s" ]; then echo Linux; else echo x86_64; fi\n',
      );
      installCommandShim(sandbox.root, "ldd", "#!/bin/sh\necho 'musl libc' >&2\nexit 1\n");
      const result = runInstallSh(["--dry-run", "--yes", "--skip-deps", "--version", "9.8.7"], {
        ...sandbox.env,
        PATH: `${sandbox.root}${delimiter}${sandbox.env.PATH ?? ""}`,
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Downloading kunai-linux-x64-musl");
    } finally {
      sandbox.cleanup();
    }
  });

  test("macOS arm64 selects and reports the darwin-arm64 target", () => {
    const result = runInstallShForDarwin("arm64");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Detected native target: darwin-arm64");
    expect(result.stdout).toContain("Downloading kunai-darwin-arm64");
  });

  test("Intel macOS selects and reports the darwin-x64 target", () => {
    const result = runInstallShForDarwin("x86_64", "0");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Detected native target: darwin-x64");
    expect(result.stdout).toContain("Downloading kunai-darwin-x64");
  });

  test("Rosetta-translated macOS selects the native darwin-arm64 target", () => {
    const result = runInstallShForDarwin("x86_64", "1");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Detected native target: darwin-arm64");
    expect(result.stdout).toContain("Downloading kunai-darwin-arm64");
  });

  test.each<readonly [string, DarwinSysctlFixture]>([
    ["missing", "missing"],
    ["failing", "failing"],
    ["non-1", "unexpected"],
  ])("%s Rosetta sysctl output safely retains darwin-x64", (_case, sysctlFixture) => {
    const result = runInstallShForDarwin("x86_64", sysctlFixture);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Detected native target: darwin-x64");
    expect(result.stdout).toContain("Downloading kunai-darwin-x64");
  });

  test("rejects lifecycle flags — use kunai upgrade / kunai uninstall instead", () => {
    const uninstall = spawnSync("bash", [INSTALL_SH, "--uninstall"], {
      encoding: "utf8",
    });
    expect(uninstall.status).not.toBe(0);
    expect(uninstall.stderr).toContain("Unknown option");

    const upgrade = spawnSync("bash", [INSTALL_SH, "--upgrade"], {
      encoding: "utf8",
    });
    expect(upgrade.status).not.toBe(0);
    expect(upgrade.stderr).toContain("Unknown option");
  });
});

describe("install.sh environment fallbacks", () => {
  test("KUNAI_INSTALL_DRY_RUN=1 runs the dry-run path with no flag", () => {
    const sandbox = createInstallerSandbox("install-sh-env-dry");
    try {
      const result = runInstallSh(["--yes", "--version", "9.8.7"], {
        ...sandbox.env,
        KUNAI_INSTALL_DRY_RUN: "1",
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("[dry-run]");
      expect(existsSync(sandbox.binDir)).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("KUNAI_INSTALL_VERSION pins the release without --version", () => {
    const sandbox = createInstallerSandbox("install-sh-env-version");
    try {
      const result = runInstallSh(["--dry-run", "--yes"], {
        ...sandbox.env,
        KUNAI_INSTALL_VERSION: "9.8.7",
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("v9.8.7");
    } finally {
      sandbox.cleanup();
    }
  });

  test("KUNAI_INSTALL_METHOD chooses the method without --method", () => {
    const sandbox = createInstallerSandbox("install-sh-env-method");
    try {
      // install_npm gates on `require node`/`require npm` — shim both so the
      // test does not depend on the host toolchain.
      const shimDir = join(sandbox.root, "shims");
      mkdirSync(shimDir, { recursive: true });
      installCommandShim(shimDir, "node");
      installCommandShim(shimDir, "npm");
      const env = withCommandPath({ ...sandbox.env, KUNAI_INSTALL_METHOD: "npm" }, shimDir);
      // npm/bun install account-wide and are refused under a dedicated
      // profile; these fixtures pin the account-wide layout.
      delete env.KUNAI_CONFIG_DIR;

      const result = runInstallSh(["--dry-run", "--yes"], env);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("npm install -g");
      expect(result.stdout).not.toContain("Downloading kunai-");
    } finally {
      sandbox.cleanup();
    }
  });

  test("KUNAI_SKIP_DEPS=1 skips the optional dependency report", () => {
    const sandbox = createInstallerSandbox("install-sh-env-skipdeps");
    try {
      const result = runInstallSh(["--dry-run", "--yes", "--version", "9.8.7"], {
        ...sandbox.env,
        KUNAI_SKIP_DEPS: "1",
      });
      expect(result.status).toBe(0);
      // Whatever this host has installed, the deps section must not run at all.
      expect(result.stdout).not.toContain("mpv is not installed");
      expect(result.stdout).not.toContain("No video player found");
      expect(result.stdout).not.toContain("already installed");
    } finally {
      sandbox.cleanup();
    }
  });
});

describe("install.sh root and stdin-execution guards", () => {
  test("--help works under `bash -s --` — the documented pipe route", () => {
    const result = spawnSync("bash", ["-s", "--", "--help"], {
      input: readFileSync(INSTALL_SH, "utf8"),
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain("can't read");
    expect(result.stdout).toContain("Kunai installer");
    expect(result.stdout).toContain("--skip-path-update");
  });

  test("refuses to install as root without the opt-in", () => {
    const sandbox = createInstallerSandbox("install-sh-root-guard");
    try {
      const shimDir = join(sandbox.root, "shims");
      mkdirSync(shimDir, { recursive: true });
      installCommandShim(shimDir, "id", "#!/bin/sh\necho 0\n");
      const env = withCommandPath(sandbox.env, shimDir);
      // The shared sandbox opts installs in for root-container CI; this test
      // exercises the guard itself.
      delete env.KUNAI_INSTALL_ALLOW_ROOT;

      const result = runInstallSh(["--yes", "--skip-deps", "--version", "9.8.7"], env);
      expect(result.status).toBe(1);
      expect(`${result.stdout}${result.stderr}`).toContain("Refusing to install as root");
    } finally {
      sandbox.cleanup();
    }
  });

  test("KUNAI_INSTALL_ALLOW_ROOT=1 lets a deliberate root install plan print", () => {
    const sandbox = createInstallerSandbox("install-sh-root-allowed");
    try {
      const shimDir = join(sandbox.root, "shims");
      mkdirSync(shimDir, { recursive: true });
      installCommandShim(shimDir, "id", "#!/bin/sh\necho 0\n");
      const env = withCommandPath({ ...sandbox.env, KUNAI_INSTALL_ALLOW_ROOT: "1" }, shimDir);

      const result = runInstallSh(["--yes", "--skip-deps", "--version", "9.8.7", "--dry-run"], env);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Kunai installer");
    } finally {
      sandbox.cleanup();
    }
  });
});

describe("install.sh release asset failures", () => {
  // The fallback half — no `zstd` on the host — runs in the glibc docker
  // image; the manifest-without-.tar.zst half is every other test here.
  test.skipIf(!Bun.which("zstd"))(
    "takes the signed .tar.zst when the host has zstd and records it as the archive",
    async () => {
      const target = hostInstallShTarget();
      const zstdName = target.zstdArchiveName;
      if (!zstdName) throw new Error("install.sh targets are tar targets");
      const body = "#!/bin/sh\necho zstd-kunai\n";
      const bytes = new TextEncoder().encode(body);
      const gzip = createReleaseArchive(target, bytes);
      const zstd = createZstdReleaseArchive(target, bytes);
      const sha = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
      const sandbox = createInstallerSandbox("install-sh-archive-zstd");
      try {
        await withReleaseFixture(
          {
            [`/download/v9.8.6/${target.archiveName}`]: { body: gzip },
            [`/download/v9.8.6/${zstdName}`]: { body: zstd },
            "/download/v9.8.6/SHA256SUMS.archives": {
              body: `${sha(gzip)}  ${target.archiveName}\n${sha(zstd)}  ${zstdName}\n`,
            },
            "/download/v9.8.6/SHA256SUMS": { body: `${sha(body)}  ${target.out}\n` },
          },
          async (baseUrl, evidence) => {
            const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.6"], {
              ...sandbox.env,
              KUNAI_DL_BASE: baseUrl,
            });

            expect(result.status, result.stderr).toBe(0);
            expect(evidence.requests).toEqual([
              "/download/v9.8.6/SHA256SUMS.archives",
              `/download/v9.8.6/${zstdName}`,
              "/download/v9.8.6/SHA256SUMS",
            ]);
            expect(readFileSync(join(sandbox.dataDir, "versions", "9.8.6", "kunai"), "utf8")).toBe(
              body,
            );
            expect(readInstallerManifest(sandbox.configDir)).toMatchObject({
              archiveName: zstdName,
              archiveSha256: sha(zstd),
              archiveSourceUrl: `${baseUrl}/download/v9.8.6/${zstdName}`,
            });
          },
        );
      } finally {
        sandbox.cleanup();
      }
    },
  );

  test("installs the verified tar.gz member and records archive provenance", async () => {
    const target = hostInstallShTarget();
    const body = "#!/bin/sh\necho archived-kunai\n";
    const archive = createReleaseArchive(target, new TextEncoder().encode(body));
    const binaryDigest = createHash("sha256").update(body).digest("hex");
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const realDd = Bun.which("dd");
    if (!realDd) throw new Error("Archive fixture requires dd");
    const sandbox = createInstallerSandbox("install-sh-archive-ok");
    try {
      const shimDir = join(sandbox.root, "shims");
      mkdirSync(shimDir, { recursive: true });
      installCommandShim(
        shimDir,
        "head",
        '#!/bin/sh\n[ "${1:-}" != "-c" ] || exit 64\nexec /usr/bin/head "$@"\n',
      );
      installCommandShim(
        shimDir,
        "dd",
        `#!/bin/sh
bounded=0
fullblock=0
for arg in "$@"; do
  case "$arg" in
    of=*) bounded=1 ;;
    iflag=fullblock) fullblock=1 ;;
  esac
done
[ "$bounded" != 1 ] || [ "$fullblock" = 1 ] || exit 64
exec ${quoteShellArgument(realDd)} "$@"
`,
      );
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${target.archiveName}`]: { body: archive },
          "/download/v9.8.7/SHA256SUMS.archives": {
            body: `${archiveDigest}  ${target.archiveName}\n`,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${binaryDigest}  ${target.out}\n`,
          },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            PATH: `${shimDir}${delimiter}${sandbox.binDir}${delimiter}${sandbox.env.PATH ?? ""}`,
          });

          expect(result.status, result.stderr).toBe(0);
          expect(evidence.requests).toEqual([
            "/download/v9.8.7/SHA256SUMS.archives",
            `/download/v9.8.7/${target.archiveName}`,
            "/download/v9.8.7/SHA256SUMS",
          ]);
          expect(readFileSync(join(sandbox.dataDir, "versions", "9.8.7", "kunai"), "utf8")).toBe(
            body,
          );
          const manifest = readInstallerManifest(sandbox.configDir);
          expect(manifest).toMatchObject({
            schemaVersion: 2,
            artifactName: target.out,
            artifactSha256: binaryDigest,
            artifactSizeBytes: Buffer.byteLength(body),
            artifactSourceUrl: `${baseUrl}/download/v9.8.7/${target.out}`,
            archiveName: target.archiveName,
            archiveSha256: archiveDigest,
            archiveSizeBytes: archive.length,
            archiveSourceUrl: `${baseUrl}/download/v9.8.7/${target.archiveName}`,
          });
          const metadata = await readInstallerVersionMetadata(sandbox.dataDir, "9.8.7");
          expect(metadata).toMatchObject({
            artifactName: target.out,
            artifactSha256: binaryDigest,
            sizeBytes: Buffer.byteLength(body),
            sourceUrl: `${baseUrl}/download/v9.8.7/${target.out}`,
            archiveName: target.archiveName,
            archiveSha256: archiveDigest,
            archiveSizeBytes: archive.length,
            archiveSourceUrl: `${baseUrl}/download/v9.8.7/${target.archiveName}`,
          });
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test.each([
    "absolute",
    "corrupt",
    "extra",
    "gzip-crc",
    "hardlink",
    "missing",
    "newline-padding",
    "symlink",
    "traversal",
    "wrong",
  ] as const)("rejects a %s tar archive without raw fallback or residue", async (kind) => {
    const target = hostInstallShTarget();
    const body = "#!/bin/sh\necho safe-binary\n";
    const canonical = createReleaseArchive(target, new TextEncoder().encode(body));
    const archive = invalidTarArchive(kind, canonical, Buffer.byteLength(body));
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const binaryDigest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox(`install-sh-archive-${kind}`);
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${target.archiveName}`]: { body: archive },
          "/download/v9.8.7/SHA256SUMS.archives": {
            body: `${archiveDigest}  ${target.archiveName}\n`,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${binaryDigest}  ${target.out}\n`,
          },
          [`/download/v9.8.7/${target.out}`]: { body: "LEGACY-RAW-MUST-NOT-RUN" },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });

          expect(result.status).not.toBe(0);
          if (kind === "gzip-crc") expect(result.stderr).toMatch(/gzip|decompress/i);
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
          expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(false);
          expect(existsSync(join(sandbox.cacheDir, "staging", "9.8.7"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects archive checksum mismatch without raw fallback", async () => {
    const target = hostInstallShTarget();
    const body = "archive-checksum-mismatch";
    const archive = createReleaseArchive(target, new TextEncoder().encode(body));
    const sandbox = createInstallerSandbox("install-sh-archive-mismatch");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${target.archiveName}`]: { body: archive },
          "/download/v9.8.7/SHA256SUMS.archives": {
            body: `${"0".repeat(64)}  ${target.archiveName}\n`,
          },
          [`/download/v9.8.7/${target.out}`]: { body: "legacy" },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain(`Checksum mismatch for ${target.archiveName}`);
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects extracted binary checksum mismatch without raw fallback or residue", async () => {
    const target = hostInstallShTarget();
    const body = "#!/bin/sh\necho archive-member\n";
    const archive = createReleaseArchive(target, new TextEncoder().encode(body));
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-extracted-mismatch");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${target.archiveName}`]: { body: archive },
          "/download/v9.8.7/SHA256SUMS.archives": {
            body: `${archiveDigest}  ${target.archiveName}\n`,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"0".repeat(64)}  ${target.out}\n`,
          },
          [`/download/v9.8.7/${target.out}`]: { body: "LEGACY-RAW-MUST-NOT-RUN" },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });

          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain(`Checksum mismatch for extracted ${target.out}`);
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
          expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(false);
          expect(existsSync(join(sandbox.cacheDir, "staging", "9.8.7"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects archive and decompressed size bombs and cleans staging", async () => {
    const target = hostInstallShTarget();
    const body = "binary-larger-than-four-bytes";
    const archive = createReleaseArchive(target, new TextEncoder().encode(body));
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const binaryDigest = createHash("sha256").update(body).digest("hex");
    for (const [label, env] of [
      ["archive", { KUNAI_DOWNLOAD_ARCHIVE_MAX_BYTES: "8" }],
      ["decompressed", { KUNAI_EXTRACTED_BINARY_MAX_BYTES: "4" }],
    ] as const) {
      const sandbox = createInstallerSandbox(`install-sh-${label}-bomb`);
      try {
        await withReleaseFixture(
          {
            [`/download/v9.8.7/${target.archiveName}`]: { body: archive },
            "/download/v9.8.7/SHA256SUMS.archives": {
              body: `${archiveDigest}  ${target.archiveName}\n`,
            },
            "/download/v9.8.7/SHA256SUMS": {
              body: `${binaryDigest}  ${target.out}\n`,
            },
          },
          async (baseUrl) => {
            const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
              ...sandbox.env,
              ...env,
              KUNAI_DL_BASE: baseUrl,
              KUNAI_DOWNLOAD_MAX_ATTEMPTS: "1",
            });
            expect(result.status).not.toBe(0);
            expect(`${result.stderr}${result.stdout}`).toMatch(/size|budget|exceeds/i);
            expect(existsSync(join(sandbox.cacheDir, "staging", "9.8.7"))).toBe(false);
          },
        );
      } finally {
        sandbox.cleanup();
      }
    }
  });

  test("fails closed when the tar extractor is missing", async () => {
    const target = hostInstallShTarget();
    const body = "archive-needs-extractor";
    const archive = createReleaseArchive(target, new TextEncoder().encode(body));
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const binaryDigest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-missing-extractor");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${target.archiveName}`]: { body: archive },
          "/download/v9.8.7/SHA256SUMS.archives": {
            body: `${archiveDigest}  ${target.archiveName}\n`,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${binaryDigest}  ${target.out}\n`,
          },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ARCHIVE_TAR_COMMAND: "kunai-test-missing-tar",
          });
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain("kunai-test-missing-tar is required");
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test.each([
    ["checksum", 404],
    ["checksum", 410],
    ["archive", 404],
    ["archive", 410],
  ] as const)("falls back to the legacy raw asset only for %s HTTP %i", async (missing, status) => {
    const target = hostInstallShTarget();
    const body = "#!/bin/sh\necho legacy-raw-fallback\n";
    const canonical = createReleaseArchive(target, new TextEncoder().encode(body));
    const archiveDigest = createHash("sha256").update(canonical).digest("hex");
    const binaryDigest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox(`install-sh-fallback-${missing}-${status}`);
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${target.archiveName}`]:
            missing === "archive" ? { status } : { body: canonical },
          "/download/v9.8.7/SHA256SUMS.archives":
            missing === "checksum"
              ? { status }
              : { body: `${archiveDigest}  ${target.archiveName}\n` },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${binaryDigest}  ${target.out}\n`,
          },
          [`/download/v9.8.7/${target.out}`]: { body },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status, result.stderr).toBe(0);
          expect(evidence.requests).toContain(`/download/v9.8.7/${target.out}`);
          expect(readFileSync(join(sandbox.dataDir, "versions", "9.8.7", "kunai"), "utf8")).toBe(
            body,
          );
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("does not use raw fallback for archive HTTP 500", async () => {
    const target = hostInstallShTarget();
    const sandbox = createInstallerSandbox("install-sh-archive-500");
    try {
      await withReleaseFixture(
        {
          "/download/v9.8.7/SHA256SUMS.archives": { status: 500 },
          [`/download/v9.8.7/${target.out}`]: { body: "legacy" },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_MAX_ATTEMPTS: "1",
          });
          expect(result.status).not.toBe(0);
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("does not use raw fallback when the archive checksum download stalls", async () => {
    const target = hostInstallShTarget();
    const sandbox = createInstallerSandbox("install-sh-archive-stall");
    try {
      await withReleaseFixture(
        {
          "/download/v9.8.7/SHA256SUMS.archives": {
            body: `${"a".repeat(64)}  ${target.archiveName}\n`,
            chunkDelayMs: 1_100,
            chunkSize: 1,
          },
          [`/download/v9.8.7/${target.out}`]: { body: "legacy" },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_MAX_ATTEMPTS: "1",
            KUNAI_DOWNLOAD_SPEED_LIMIT: "10",
            KUNAI_DOWNLOAD_SPEED_TIME: "1",
          });
          expect(result.status).not.toBe(0);
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
          expect(existsSync(join(sandbox.cacheDir, "staging", "9.8.7"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("pins a resolved latest binary and checksum to the immutable release URL", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho kunai-fixture\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-latest-url");
    try {
      await withReleaseFixture(
        {
          "/releases/latest": {
            body: JSON.stringify({ tag_name: "v9.8.7" }),
            headers: { "content-type": "application/json" },
          },
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_RELEASES_API: `${baseUrl}/releases/latest`,
            PATH: `${sandbox.binDir}${delimiter}${sandbox.env.PATH ?? ""}`,
          });

          expect(result.status).toBe(0);
          expect(result.stdout).toContain(`Downloading ${asset} (v9.8.7)`);
          expect(evidence.requests).toEqual([
            "/releases/latest",
            "/download/v9.8.7/SHA256SUMS.archives",
            "/download/v9.8.7/SHA256SUMS",
            `/download/v9.8.7/${asset}`,
          ]);
          expect(evidence.requests.some((path) => path.includes("/latest/download"))).toBe(false);

          const metadata = await readInstallerVersionMetadata(sandbox.dataDir, "9.8.7");
          expect(metadata.sourceUrl).toBe(`${baseUrl}/download/v9.8.7/${asset}`);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects an empty downloaded asset", async () => {
    const asset = hostInstallShAsset();
    const sandbox = createInstallerSandbox("install-sh-empty");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body: "" },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"0".repeat(64)}  ${asset}\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain(`Downloaded asset ${asset} is empty`);
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects a SHA256SUMS file with no matching asset entry", async () => {
    const asset = hostInstallShAsset();
    const body = "payload-bytes-for-checksum";
    const sandbox = createInstallerSandbox("install-sh-missum");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"a".repeat(64)}  other-asset\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain(`SHA256SUMS has no entry for ${asset}`);
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("404 guidance mentions npm, bun, source, and pinned version", async () => {
    const asset = hostInstallShAsset();
    const sandbox = createInstallerSandbox("install-sh-404");
    try {
      await withReleaseFixture({}, async (baseUrl) => {
        const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
          ...sandbox.env,
          KUNAI_DL_BASE: baseUrl,
        });
        expect(result.status).not.toBe(0);
        // Checksum is fetched first (parity with installLatest); 404 may name SHA256SUMS or asset.
        expect(result.stderr).toMatch(new RegExp(`${asset}|SHA256SUMS`));
        expect(result.stderr).toContain("--method npm");
        expect(result.stderr).toContain("--method bun");
        expect(result.stderr).toContain("--method source");
        expect(result.stderr).toContain("--version");
        expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
      });
    } finally {
      sandbox.cleanup();
    }
  });

  test("accepts a matching checksum from the local fixture", async () => {
    const asset = hostInstallShAsset();
    const body = "#! /bin/sh\necho kunai-fixture\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-ok");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${digest}  ${asset}\n`,
          },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            PATH: `${sandbox.binDir}${delimiter}${sandbox.env.PATH ?? ""}`,
          });
          expect(result.status).toBe(0);
          expect(result.stdout).toContain(`Downloading ${asset} (v9.8.7)`);
          expect(evidence.requests).toEqual([
            "/download/v9.8.7/SHA256SUMS.archives",
            "/download/v9.8.7/SHA256SUMS",
            `/download/v9.8.7/${asset}`,
          ]);
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(true);
          // This one is first on PATH, so there is nothing to settle.
          expect(result.stdout).not.toContain("PATH winner");
          expect(result.stdout).not.toContain("Open Kunai now?");
          expect(result.stdout).not.toContain("\u001b[");

          const manifest = readInstallerManifest(sandbox.configDir);
          expect(manifest.schemaVersion).toBe(2);
          expect(manifest.method).toBe("binary");
          expect(manifest.activeVersion).toBe("9.8.7");
          expect(manifest.preferredChannel).toBe("stable");
          expect(manifest.launcherPath).toBe(join(sandbox.binDir, "kunai"));
          expect(manifest.versionedPath).toBe(join(sandbox.dataDir, "versions", "9.8.7", "kunai"));
          expect(manifest.downloadBaseUrl).toBe(baseUrl);
          expect(manifest.artifactSha256).toBe(digest);
          expect(manifest.artifactName).toBe(asset);
          expect(manifest.artifactSizeBytes).toBe(Buffer.byteLength(body));
          expect(Array.isArray(manifest.managedPaths)).toBe(true);
          expect(manifest.managedPaths).toContain(sandbox.dataDir);
          expect(manifest.managedPaths).toContain(sandbox.cacheDir);
          expect(Date.parse(manifest.installedAt)).not.toBeNaN();
          expect(Date.parse(manifest.updatedAt)).not.toBeNaN();
          expect(existsSync(join(sandbox.dataDir, "versions", "9.8.7", "version.json"))).toBe(true);
          const versionMetadata = await readInstallerVersionMetadata(sandbox.dataDir, "9.8.7");
          expect(versionMetadata.sourceUrl).toBe(`${baseUrl}/download/v9.8.7/${asset}`);
          expect(existsSync(join(sandbox.dataDir, "locks"))).toBe(true);
          expect(existsSync(join(sandbox.dataDir, "transactions"))).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });
});

test.skipIf(process.platform === "win32")(
  "install.sh reports the startup failure and leaves no active install",
  async () => {
    const asset = hostInstallShAsset();
    const body =
      '#!/bin/sh\n[ "$DO_NOT_TRACK" = 1 ] || exit 90\necho "fixture loader error" >&2\nexit 127\n';
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-loader-failure");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--version", "9.8.7", "--yes", "--skip-deps"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            DO_NOT_TRACK: "0",
          });
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain("fixture loader error");
          expect(result.stderr).toContain("Re-run the installer with --version 9.8.7");
          expect(result.stdout).not.toContain("Installed kunai");
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
          expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(false);
          expect(existsSync(join(sandbox.dataDir, "versions", "9.8.7", "kunai"))).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  },
);

/**
 * Release markers: one best-effort request after a successful install,
 * `install.marker` for a fresh install and `update.marker` over an existing
 * one, so GitHub's download count tells installs from updates. Kunai receives
 * nothing.
 * The sandbox forces DO_NOT_TRACK=1, so every other test here also proves the
 * opt-out; these turn it off explicitly to see the request at all.
 */
describe("install.sh release markers", () => {
  const MARKER = "/download/v9.8.7/install.marker";
  const TRACKING_ALLOWED = { DO_NOT_TRACK: "0", CI: "0", KUNAI_NO_MARKER: "" } as const;

  /** Usage analytics on, as Kunai writes it after an explicit yes. */
  const seedConsent = (configDir: string) => {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "config.json"),
      JSON.stringify({ analytics: "enabled", analyticsNoticeShown: true }),
    );
  };

  async function installWith(
    env: Readonly<Record<string, string>>,
    marker: { readonly status: number } | null,
    options: { readonly corruptChecksum?: boolean; readonly consent?: boolean } = {},
  ) {
    const asset = hostInstallShAsset();
    const body = "#! /bin/sh\necho kunai-fixture\n";
    const digest = createHash("sha256")
      .update(options.corruptChecksum ? "other" : body)
      .digest("hex");
    const routes: [string, ReleaseFixtureRoute][] = [
      [`/download/v9.8.7/${asset}`, { body }],
      ["/download/v9.8.7/SHA256SUMS", { body: `${digest}  ${asset}\n` }],
    ];
    if (marker) routes.push([MARKER, { status: marker.status, body: "marker" }]);
    const sandbox = createInstallerSandbox("install-sh-marker");
    if (options.consent !== false) seedConsent(sandbox.configDir);
    const outcomes: { status: number; stdout: string; stderr: string; requests: string[] }[] = [];
    try {
      await withReleaseFixture(Object.fromEntries(routes), async (baseUrl, evidence) => {
        const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
          ...sandbox.env,
          ...env,
          KUNAI_DL_BASE: baseUrl,
          PATH: `${sandbox.binDir}${delimiter}${sandbox.env.PATH ?? ""}`,
        });
        outcomes.push({ ...result, requests: [...evidence.requests] });
      });
    } finally {
      sandbox.cleanup();
    }
    const outcome = outcomes[0];
    if (!outcome) throw new Error("installer did not run");
    return outcome;
  }

  test("without usage analytics consent nothing is fetched, even with every opt-out off", async () => {
    const result = await installWith(TRACKING_ALLOWED, { status: 200 }, { consent: false });
    expect(result.status).toBe(0);
    expect(result.requests).not.toContain(MARKER);
  });

  test("with usage analytics on, an install fetches install.marker once, after it succeeded", async () => {
    const result = await installWith(TRACKING_ALLOWED, { status: 200 });
    expect(result.status).toBe(0);
    expect(result.requests.filter((path) => path === MARKER)).toHaveLength(1);
    expect(result.requests.at(-1)).toBe(MARKER);
  });

  test("a failing marker is silent and never fails the install", async () => {
    const quiet = await installWith(TRACKING_ALLOWED, null);
    expect(quiet.status).toBe(0);
    expect(quiet.requests).toContain(MARKER);
    expect(`${quiet.stdout}${quiet.stderr}`).not.toMatch(/install\.marker|marker request/i);
  });

  test.each([[{ DO_NOT_TRACK: "1" }], [{ CI: "true" }], [{ KUNAI_NO_MARKER: "1" }]])(
    "is skipped under %j",
    async (optOut) => {
      const result = await installWith({ ...TRACKING_ALLOWED, ...optOut }, { status: 200 });
      expect(result.status).toBe(0);
      expect(result.requests).not.toContain(MARKER);
    },
  );

  test("an upgrade over an existing install counts as an update; a same-version reinstall as neither", async () => {
    const asset = hostInstallShAsset();
    const body = "#! /bin/sh\necho kunai-fixture\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const routes: [string, ReleaseFixtureRoute][] = [];
    for (const version of ["9.8.7", "9.8.8"]) {
      routes.push([`/download/v${version}/${asset}`, { body }]);
      routes.push([`/download/v${version}/SHA256SUMS`, { body: `${digest}  ${asset}\n` }]);
      routes.push([`/download/v${version}/install.marker`, { body: "marker" }]);
      routes.push([`/download/v${version}/update.marker`, { body: "marker" }]);
    }
    const sandbox = createInstallerSandbox("install-sh-marker-upgrade");
    seedConsent(sandbox.configDir);
    const markersPerRun: string[][] = [];
    try {
      await withReleaseFixture(Object.fromEntries(routes), async (baseUrl, evidence) => {
        for (const version of ["9.8.7", "9.8.8", "9.8.8"]) {
          const before = evidence.requests.length;
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", version], {
            ...sandbox.env,
            ...TRACKING_ALLOWED,
            KUNAI_DL_BASE: baseUrl,
            PATH: `${sandbox.binDir}${delimiter}${sandbox.env.PATH ?? ""}`,
          });
          expect(result.status, `${result.stderr}${result.stdout}`).toBe(0);
          markersPerRun.push(
            evidence.requests.slice(before).filter((path) => path.endsWith(".marker")),
          );
        }
      });
    } finally {
      sandbox.cleanup();
    }
    expect(markersPerRun).toEqual([
      ["/download/v9.8.7/install.marker"],
      ["/download/v9.8.8/update.marker"],
      [],
    ]);
  });

  test("is not fetched when the install fails", async () => {
    const result = await installWith(TRACKING_ALLOWED, { status: 200 }, { corruptChecksum: true });
    expect(result.status).not.toBe(0);
    expect(result.requests).not.toContain(MARKER);
  });
});

describe("install.sh lifecycle contract", () => {
  test("does not start a download while uninstall owns the lifecycle lock", async () => {
    const sandbox = createInstallerSandbox("install-sh-lifecycle-lock");
    seedLifecycleLock(sandbox.dataDir, process.pid);
    try {
      await withReleaseFixture({}, async (baseUrl, evidence) => {
        const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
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
    const sandbox = createInstallerSandbox("install-sh-lifecycle-foreign");
    const path = seedLifecycleLock(sandbox.dataDir, {
      pid: 2_147_483_646,
      hostname: " Another-Host.Example ",
      external: true,
    });
    try {
      await withReleaseFixture({}, async (baseUrl, evidence) => {
        const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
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
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho lifecycle-reused-pid\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-lifecycle-reused");
    seedLifecycleLock(sandbox.dataDir, {
      pid: process.pid,
      processStartId: "linux-proc:0",
      external: true,
    });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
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
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho lifecycle-partial\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-lifecycle-partial");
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
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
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

  test.each(["../1.2.3", "1.2.3-beta", "01.2.3", "1.2", "v1.2.3-rc.1"])(
    "rejects invalid version %s before creating directories",
    (version) => {
      const sandbox = createInstallerSandbox(
        `install-sh-badver-${version.replace(/[^\w.-]/g, "_")}`,
      );
      try {
        const result = runInstallSh(["--yes", "--skip-deps", "--version", version], sandbox.env);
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
    const asset = hostInstallShAsset();
    const body = "#! /bin/sh\necho kunai-retry\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-503");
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
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            PATH: `${sandbox.binDir}${delimiter}${sandbox.env.PATH ?? ""}`,
          });
          expect(result.status).toBe(0);
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("does not retry 404", async () => {
    const asset = hostInstallShAsset();
    const sandbox = createInstallerSandbox("install-sh-404-noretry");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: {
            body: "gone",
            status: 404,
            failuresBeforeSuccess: 0,
          },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_RETRY_BASE_MS: "200",
          });
          expect(result.status).not.toBe(0);
          expect(new Set(evidence.requests).size).toBe(evidence.requests.length);
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects oversized download via max-filesize", async () => {
    const asset = hostInstallShAsset();
    const oversized = "x".repeat(4096);
    const sandbox = createInstallerSandbox("install-sh-oversize");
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
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_MAX_BYTES: "1024",
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toMatch(
            /size|filesize|too large|max|Download failed|network, stall/i,
          );
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
          // Staging txn dirs must be cleaned on failure.
          if (existsSync(join(sandbox.cacheDir, "staging"))) {
            const leftover = readdirSync(join(sandbox.cacheDir, "staging"), {
              recursive: true,
              encoding: "utf8",
            });
            expect(leftover.filter((e) => String(e).includes(asset))).toEqual([]);
          }
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects oversized streamed body when curl exits non-zero (no Content-Length)", async () => {
    // Without Content-Length, curl --max-filesize can leave a partial file with HTTP 200
    // and exit 63. bounded_download must honor curl exit and delete the partial.
    const asset = hostInstallShAsset();
    const oversized = "x".repeat(4096);
    const sandbox = createInstallerSandbox("install-sh-oversize-chunked");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: {
            body: oversized,
            // ReadableStream response omits Content-Length → TE chunked.
            chunkDelayMs: 0,
            chunkSize: 256,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"a".repeat(64)}  ${asset}\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_MAX_BYTES: "1024",
            KUNAI_DOWNLOAD_MAX_ATTEMPTS: "1",
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toMatch(
            /size|filesize|too large|max|Download failed|network, stall|curl exit/i,
          );
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
          if (existsSync(join(sandbox.cacheDir, "staging"))) {
            const leftover = readdirSync(join(sandbox.cacheDir, "staging"), {
              recursive: true,
              encoding: "utf8",
            });
            expect(leftover.filter((e) => String(e).includes(asset))).toEqual([]);
          }
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects stalled download and removes staging partials", async () => {
    const asset = hostInstallShAsset();
    const sandbox = createInstallerSandbox("install-sh-stall");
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
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_SPEED_TIME: "1",
            KUNAI_DOWNLOAD_SPEED_LIMIT: "1000",
            KUNAI_DOWNLOAD_TOTAL_SECONDS: "5",
            KUNAI_DOWNLOAD_MAX_ATTEMPTS: "1",
          });
          expect(result.status).not.toBe(0);
          expect(existsSync(join(sandbox.binDir, "kunai"))).toBe(false);
          // Staging txn dirs must be cleaned; empty staging root is ok.
          if (existsSync(join(sandbox.cacheDir, "staging"))) {
            const leftover = readdirSync(join(sandbox.cacheDir, "staging"), {
              recursive: true,
              encoding: "utf8",
            });
            expect(leftover.filter((e) => e.includes(asset) || e.endsWith("kunai"))).toEqual([]);
          }
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("preserves old launcher and manifest when a new install fails", async () => {
    const asset = hostInstallShAsset();
    const sandbox = createInstallerSandbox("install-sh-preserve");
    mkdirSync(sandbox.binDir, { recursive: true });
    mkdirSync(sandbox.configDir, { recursive: true });
    mkdirSync(join(sandbox.dataDir, "versions", "1.0.0"), { recursive: true });
    const oldBinary = join(sandbox.dataDir, "versions", "1.0.0", "kunai");
    const launcher = join(sandbox.binDir, "kunai");
    writeFileSync(oldBinary, "#!/bin/sh\necho old\n", { mode: 0o755 });
    writeFileSync(launcher, "", { mode: 0o755 });
    // Symlink-like: write a tiny script launcher standing in for the old install.
    writeFileSync(launcher, "#!/bin/sh\nexec echo old-launcher\n", { mode: 0o755 });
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
          [`/download/v9.8.7/${asset}`]: { body: "bad-payload" },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"d".repeat(64)}  ${asset}\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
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

  function transactionScript(): string {
    const source = readFileSync(INSTALL_SH, "utf8");
    const start = source.indexOf("begin_transaction() {");
    const end = source.indexOf("activate_launcher() {", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    return `set -eu
DATA_DIR="$KUNAI_DATA_DIR"
CACHE_DIR="$KUNAI_CACHE_DIR"
${source.slice(start, end)}
json_escape() { printf '%s' "$1"; }
iso_now() { printf '%s' now; }
`;
  }

  test("another version's cleanup cannot interrupt transaction publication", () => {
    const sandbox = createInstallerSandbox("install-sh-transaction-publish");
    try {
      // Simulate shell cleanup at mkdir and file open, plus native retention
      // removing the empty directory twice before the third attempt succeeds.
      for (const pause of ["mkdir", "cat", "prune"]) {
        const script = `${transactionScript()}
prunes=0
mkdir() {
  command mkdir "$@"
  if [[ "$pause" == mkdir ]]; then cleanup_abandoned_transactions; fi
  if [[ "$pause" == prune && "$prunes" -lt 2 ]]; then
    rmdir "$DATA_DIR/transactions"
    prunes=$((prunes + 1))
  fi
}
cat() {
  if [[ "$pause" == cat ]]; then cleanup_abandoned_transactions; fi
  command cat "$@"
}
record="$DATA_DIR/transactions/$pause.json"
begin_transaction "$pause" install 9.8.7 "$CACHE_DIR/staging/9.8.7/txn" "$record"
command cat "$record"
finish_transaction "$record"
`;
        const result = spawnSync("bash", ["-c", script], {
          encoding: "utf8",
          env: { ...sandbox.env, pause },
        });
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({ id: pause, version: "9.8.7" });
        expect(readdirSync(join(sandbox.dataDir, "transactions"))).toEqual([]);
      }
    } finally {
      sandbox.cleanup();
    }
  });

  test("a retry reclaims only a dead shell's unpublished record", () => {
    const sandbox = createInstallerSandbox("install-sh-transaction-retry");
    const dir = join(sandbox.dataDir, "transactions");
    try {
      const script = transactionScript();
      // Stop before rename without running the installer's EXIT trap.
      const writer = spawnSync(
        "bash",
        [
          "-c",
          `${script}
mv() {
  cleanup_abandoned_transactions
  test -f "$2"
  exit 77
}
id="$(date +%s)-$$"
begin_transaction "$id" install 9.8.7 "$CACHE_DIR/staging/9.8.7/txn" "$DATA_DIR/transactions/$id.json"
`,
        ],
        { encoding: "utf8", env: sandbox.env },
      );
      expect(writer.status, writer.stderr).toBe(77);
      const [temp = ""] = readdirSync(dir);
      expect(temp).toEndWith(`-${writer.pid}.json.tmp`);
      const record = join(dir, temp);
      const other = join(dir, `1000000000-${writer.pid}.json.tmp`);
      writeFileSync(other, "unrelated file");
      const link = join(dir, `1000000001-${writer.pid}.json.tmp`);
      symlinkSync(record, link);
      const retry = spawnSync("bash", ["-c", `${script}\ncleanup_abandoned_transactions`], {
        encoding: "utf8",
        env: sandbox.env,
      });
      expect(retry.status, retry.stderr).toBe(0);
      expect(existsSync(record)).toBe(false);
      expect(readFileSync(other, "utf8")).toBe("unrelated file");
      expect(readlinkSync(link)).toBe(record);
    } finally {
      sandbox.cleanup();
    }
  });

  test("different versions download concurrently and serialize launcher plus manifest activation", async () => {
    const asset = hostInstallShAsset();
    const versions = ["9.8.7", "9.8.8"] as const;
    const bodies = {
      "9.8.7": "#!/bin/sh\necho version-9.8.7\n",
      "9.8.8": "#!/bin/sh\necho version-9.8.8\n",
    } as const;
    const sandbox = createInstallerSandbox("install-sh-activation-concurrency");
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
        // The installer that finishes downloading first holds for the lock
        // while its sibling is still downloading; on a slow runner that gap
        // must not exhaust the installer's own lock timeout before the harness
        // has seen both and released the lock.
        const installs = versions.map((version) =>
          runInstallShAsync(["--yes", "--skip-deps", "--version", version], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "60000",
          }),
        );
        await waitForPaths(
          versions.map((version) => join(sandbox.dataDir, "versions", version, "version.json")),
        );
        const launcherBeforeRelease = existsSync(join(sandbox.binDir, "kunai"));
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
          join(sandbox.dataDir, "versions", manifest.activeVersion, "kunai"),
        );
        // The launcher is the ownership-bound wrapper, not a symlink — it
        // names the active version inside the version store.
        expect(readFileSync(join(sandbox.binDir, "kunai"), "utf8")).toContain(
          `/data/versions/${manifest.activeVersion}/kunai`,
        );
        expect(existsSync(activationPath)).toBe(false);
      });
    } finally {
      sandbox.cleanup();
    }
  });

  test("reclaims a dead activation owner", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho stale-owner-reclaimed\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-activation-stale");
    const activationPath = seedActivationLock(sandbox.dataDir, { pid: 2_147_483_646 });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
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

  test("does not elect an orphaned reclaim temp as an activation claim", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho orphan-reclaim-temp\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-orphan-reclaim-temp");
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
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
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

  test("does not reclaim a foreign-host activation owner", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho foreign-owner\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-activation-foreign");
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
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "40",
            KUNAI_ACTIVATION_LOCK_POLL_MS: "5",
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
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho corrupt-owner\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-activation-corrupt-schema");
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
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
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
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho activation-timeout\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-activation-timeout");
    const activationPath = seedActivationLock(sandbox.dataDir, { pid: process.pid });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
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

  test("bounds activation contention by real elapsed time when poll exceeds timeout", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho activation-real-deadline\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-activation-real-deadline");
    seedActivationLock(sandbox.dataDir, { pid: process.pid });
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const install = runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "40",
            KUNAI_ACTIVATION_LOCK_POLL_MS: "2000",
          });
          await waitForPaths([join(sandbox.dataDir, "versions", "9.8.7", "version.json")]);
          const activationStartedAt = performance.now();
          const result = await install;
          expect(result.status).not.toBe(0);
          // Discriminates "observed the 40ms deadline" (~100ms) from "slept a
          // full poll" (>=2000ms) with 10x headroom on both sides — the earlier
          // 300ms bound against a 500ms poll flaked at 312ms on a loaded macOS
          // runner.
          expect(performance.now() - activationStartedAt).toBeLessThan(1000);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("a failed reclaim with zero poll observes the activation deadline instead of hot-looping", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho reclaim-deadline\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-reclaim-deadline");
    seedActivationLock(sandbox.dataDir, { pid: 2_147_483_646 });
    const shimDir = join(sandbox.root, "shims");
    mkdirSync(shimDir, { recursive: true });
    const realMv = Bun.which("mv");
    if (!realMv) throw new Error("mv is required for installer integration tests");
    installCommandShim(
      shimDir,
      "mv",
      `#!/bin/sh\ncase " $* " in *.reclaim.*) exit 73 ;; esac\nexec "${realMv}" "$@"\n`,
    );
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallShWithin(
            ["--yes", "--skip-deps", "--version", "9.8.7"],
            {
              ...sandbox.env,
              KUNAI_DL_BASE: baseUrl,
              KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "40",
              KUNAI_ACTIVATION_LOCK_POLL_MS: "0",
              PATH: `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`,
            },
            // Bounds *termination*, not speed. A zero poll that hot-loops never
            // returns, so any finite completion proves the contract — while the
            // budget has to cover the whole script (bash startup, the shimmed
            // `mv`, the fixture download and its checksum), not just the 40ms
            // lock wait. At 500ms a loaded macOS runner lost the race at 541ms
            // and reported a hot-loop that was not there. Do not tighten this
            // to make it "stricter": it would only re-pin one runner's speed.
            ACTIVATION_TERMINATION_BUDGET_MS,
          );
          expect(result).not.toBeNull();
          expect(result?.status).not.toBe(0);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("fails closed when an injected hard-link failure prevents quarantine restore", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho quarantine-restore\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-quarantine-restore-failure");
    seedActivationLock(sandbox.dataDir, { pid: 2_147_483_646 });
    const shimDir = join(sandbox.root, "shims");
    mkdirSync(shimDir, { recursive: true });
    const realMv = Bun.which("mv");
    const realLn = Bun.which("ln");
    if (!realMv || !realLn) throw new Error("mv and ln are required for installer tests");
    installCommandShim(
      shimDir,
      "mv",
      `#!/bin/sh\n"${realMv}" "$@" || exit $?\ncase "\${2:-}" in *.quarantine.*) printf ' ' >>"\${2}" ;; esac\n`,
    );
    installCommandShim(
      shimDir,
      "ln",
      `#!/bin/sh\ncase " $* " in *.quarantine.*activation.lock*) exit 74 ;; esac\nexec "${realLn}" "$@"\n`,
    );
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_ACTIVATION_LOCK_TIMEOUT_MS: "100",
            KUNAI_ACTIVATION_LOCK_POLL_MS: "5",
            PATH: `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`,
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toMatch(/quarantine|activation lock/i);
          expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(false);
          expect(
            readdirSync(join(sandbox.dataDir, "locks")).some((name) =>
              name.includes("activation.lock.quarantine"),
            ),
          ).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("surfaces an injected hard-link failure while releasing quarantined ownership", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho release-quarantine-restore\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-release-quarantine-failure");
    const shimDir = join(sandbox.root, "shims");
    mkdirSync(shimDir, { recursive: true });
    const realMv = Bun.which("mv");
    const realLn = Bun.which("ln");
    const realSed = Bun.which("sed");
    if (!realMv || !realLn || !realSed) {
      throw new Error("mv, ln, and sed are required for installer tests");
    }
    installCommandShim(
      shimDir,
      "mv",
      `#!/bin/sh\n"${realMv}" "$@" || exit $?\ncase "\${2:-}" in *.release.*) mutated="\${2}.mutated"; "${realSed}" 's/"ownerId":"[^"]*"/"ownerId":"injected-other-owner"/' "\${2}" >"$mutated" || exit $?; "${realMv}" "$mutated" "\${2}" ;; esac\n`,
    );
    installCommandShim(
      shimDir,
      "ln",
      `#!/bin/sh\ncase " $* " in *.release.*activation.lock*) exit 74 ;; esac\nexec "${realLn}" "$@"\n`,
    );
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            PATH: `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`,
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toMatch(/restore activation lock quarantine/i);
          expect(
            readdirSync(join(sandbox.dataDir, "locks")).some((name) =>
              name.includes("activation.lock.quarantine"),
            ),
          ).toBe(true);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("releases the activation lock when manifest publication fails", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho manifest-failure\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-activation-failure");
    const activationPath = seedActivationLock(sandbox.dataDir, { pid: 2_147_483_646 });
    // The account-wide layout resolves config under the platform default —
    // XDG_CONFIG_HOME on Linux, ~/Library/Application Support on macOS — and
    // that is where the manifest commit must fail, so the file goes there.
    const defaultConfigDir = defaultInstallShPaths(sandbox.env).configDir;
    mkdirSync(dirname(defaultConfigDir), { recursive: true });
    writeFileSync(defaultConfigDir, "not-a-directory");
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
          const result = await runInstallShAsync(
            ["--yes", "--skip-deps", "--version", "9.8.7"],
            env,
          );
          expect(result.status).not.toBe(0);
          expect(existsSync(activationPath)).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("restores the previous launcher when manifest commit fails after replacement", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho replacement\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-activation-restore");
    mkdirSync(join(sandbox.dataDir, "versions", "1.0.0"), { recursive: true });
    mkdirSync(sandbox.binDir, { recursive: true });
    mkdirSync(sandbox.configDir, { recursive: true });
    const previousPath = join(sandbox.dataDir, "versions", "1.0.0", "kunai");
    const launcher = join(sandbox.binDir, "kunai");
    writeFileSync(previousPath, "#!/bin/sh\necho previous\n", { mode: 0o755 });
    symlinkSync(previousPath, launcher);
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
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "2.0.0"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).not.toBe(0);
          expect(readlinkSync(launcher)).toBe(previousPath);
          expect(readFileSync(manifestPath, "utf8")).toBe(oldManifest);
          expect(existsSync(join(sandbox.dataDir, "locks", "activation.lock"))).toBe(false);
        },
      );
    } finally {
      chmodSync(sandbox.configDir, 0o755);
      sandbox.cleanup();
    }
  });

  test("retains a flat-launcher backup when restoration itself fails", async () => {
    const asset = hostInstallShAsset();
    const body = "#!/bin/sh\necho replacement\n";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-sh-activation-restore-failure");
    mkdirSync(sandbox.binDir, { recursive: true });
    mkdirSync(sandbox.configDir, { recursive: true });
    const launcher = join(sandbox.binDir, "kunai");
    writeFileSync(launcher, "#!/bin/sh\necho legacy-flat\n", { mode: 0o755 });
    writeFileSync(
      join(sandbox.configDir, "install.json"),
      `${JSON.stringify({
        schemaVersion: 1,
        method: "binary",
        activeVersion: "1.0.0",
        preferredChannel: "stable",
        launcherPath: launcher,
        managedPaths: [sandbox.dataDir, sandbox.cacheDir],
        downloadBaseUrl: "https://example.test/releases",
        installedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      })}\n`,
    );
    const shimDir = join(sandbox.root, "shims");
    mkdirSync(shimDir, { recursive: true });
    const realMv = Bun.which("mv");
    if (!realMv) throw new Error("mv is required for installer integration tests");
    installCommandShim(
      shimDir,
      "mv",
      `#!/bin/sh\ncase " $* " in *.activation-backup.*) exit 73 ;; esac\nexec "${realMv}" "$@"\n`,
    );
    chmodSync(sandbox.configDir, 0o555);
    try {
      await withReleaseFixture(
        {
          [`/download/v2.0.0/${asset}`]: { body },
          "/download/v2.0.0/SHA256SUMS": { body: `${digest}  ${asset}\n` },
        },
        async (baseUrl) => {
          const result = await runInstallShAsync(["--yes", "--skip-deps", "--version", "2.0.0"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            PATH: `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`,
          });
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain("Launcher restoration failed");
          expect(
            readdirSync(sandbox.binDir).some((name) => name.includes("activation-backup")),
          ).toBe(true);
        },
      );
    } finally {
      chmodSync(sandbox.configDir, 0o755);
      sandbox.cleanup();
    }
  });
});

describe("install.sh package activeVersion", () => {
  test.skipIf(process.getuid?.() === 0)(
    "rejects an unwritable npm prefix before npm install",
    () => {
      const sandbox = createInstallerSandbox("install-sh-npm-unwritable");
      const prefix = join(sandbox.root, "npm-prefix");
      try {
        const shimDir = join(sandbox.root, "shims");
        mkdirSync(shimDir);
        mkdirSync(prefix, { mode: 0o555 });
        installCommandShim(shimDir, "node");
        installCommandShim(
          shimDir,
          "npm",
          '#!/bin/sh\ncase "$1" in prefix) echo "$NPM_FIXTURE_PREFIX";; root) echo "$NPM_FIXTURE_PREFIX/lib/node_modules";; install) echo unexpected-install;; esac\n',
        );
        const env = withCommandPath({ ...sandbox.env, NPM_FIXTURE_PREFIX: prefix }, shimDir);
        delete env.KUNAI_CONFIG_DIR;
        const result = runInstallSh(["--method", "npm", "--yes", "--skip-deps"], env);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("npm config set prefix ~/.local");
        expect(result.stdout).not.toContain("unexpected-install");
      } finally {
        if (existsSync(prefix)) chmodSync(prefix, 0o755);
        sandbox.cleanup();
      }
    },
  );

  test("npm ignores stale PATH kunai, needs no Bun, and records npm-owned evidence", () => {
    const sandbox = createInstallerSandbox("install-sh-npm-version");
    try {
      const shimDir = join(sandbox.root, "shims");
      const npmRoot = join(sandbox.root, "npm-root");
      const npmPrefix = join(sandbox.root, "npm-prefix");
      mkdirSync(shimDir, { recursive: true });
      mkdirSync(join(npmRoot, "@kitsunekode", "kunai"), { recursive: true });
      writeFileSync(
        join(npmRoot, "@kitsunekode", "kunai", "package.json"),
        JSON.stringify({ name: "@kitsunekode/kunai", version: "4.5.6" }),
      );
      installCommandShim(shimDir, "node");
      installCommandShim(
        shimDir,
        "npm",
        '#!/bin/sh\ncase "$1 $2" in "root -g") echo "$KUNAI_NPM_ROOT" ;; "prefix -g") echo "$KUNAI_NPM_PREFIX" ;; esac\nexit 0\n',
      );
      installCommandShim(
        shimDir,
        "bun",
        '#!/bin/sh\necho invoked > "$KUNAI_BUN_MARKER"\nexit 99\n',
      );
      installCommandShim(shimDir, "kunai", '#!/bin/sh\necho "kunai 1.0.0 (stale-path)"\n');

      const env: NodeJS.ProcessEnv = {
        ...sandbox.env,
        KUNAI_NPM_ROOT: npmRoot,
        KUNAI_NPM_PREFIX: npmPrefix,
        KUNAI_BUN_MARKER: join(sandbox.root, "bun-invoked"),
        PATH: `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`,
      };
      delete env.KUNAI_CONFIG_DIR;
      const result = runInstallSh(["--method", "npm", "--yes", "--skip-deps"], env);

      expect(result.status).toBe(0);
      const manifest = readInstallerManifest(defaultInstallShPaths(env).configDir);
      expect(manifest.method).toBe("npm-global");
      expect(manifest.activeVersion).toBe("4.5.6");
      expect(manifest.activeVersion).not.toBe("latest");
      expect(manifest.launcherPath).toBe(join(npmPrefix, "bin", "kunai"));
      expect(result.stderr + result.stdout).toContain(`${join(npmPrefix, "bin")} is not on PATH`);
      expect(result.stdout).not.toContain("bun found");
      expect(existsSync(join(sandbox.root, "bun-invoked"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("bun ignores stale PATH kunai and records Bun-owned evidence", () => {
    const sandbox = createInstallerSandbox("install-sh-bun-version");
    try {
      const shimDir = join(sandbox.root, "shims");
      const bunRoot = join(sandbox.root, "bun-root");
      mkdirSync(shimDir, { recursive: true });
      mkdirSync(join(bunRoot, "install", "global", "node_modules", "@kitsunekode", "kunai"), {
        recursive: true,
      });
      writeFileSync(
        join(bunRoot, "install", "global", "node_modules", "@kitsunekode", "kunai", "package.json"),
        JSON.stringify({ name: "@kitsunekode/kunai", version: "7.8.9" }),
      );
      installCommandShim(shimDir, "bun", "#!/bin/sh\nexit 0\n");
      installCommandShim(shimDir, "kunai", '#!/bin/sh\necho "kunai 1.0.0 (stale-path)"\n');

      const env: NodeJS.ProcessEnv = {
        ...sandbox.env,
        BUN_INSTALL: bunRoot,
        PATH: `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`,
      };
      delete env.KUNAI_CONFIG_DIR;
      const result = runInstallSh(["--method", "bun", "--yes", "--skip-deps"], env);

      expect(result.status).toBe(0);
      const manifest = readInstallerManifest(defaultInstallShPaths(env).configDir);
      expect(manifest.method).toBe("bun-global");
      expect(manifest.activeVersion).toBe("7.8.9");
      expect(manifest.activeVersion).not.toBe("latest");
      expect(manifest.launcherPath).toBe(join(bunRoot, "bin", "kunai"));
      expect(result.stderr + result.stdout).toContain(`${join(bunRoot, "bin")} is not on PATH`);
    } finally {
      sandbox.cleanup();
    }
  });

  test("source install records its Bun link and adds a new PATH entry", () => {
    const sandbox = createInstallerSandbox("install-sh-source-path");
    try {
      const shimDir = join(sandbox.root, "shims");
      const checkout = join(sandbox.root, "checkout");
      const bunBin = join(sandbox.root, "Bun tools", "bin");
      const rc = join(sandbox.root, ".zshrc");
      mkdirSync(shimDir);
      mkdirSync(join(checkout, ".git"), { recursive: true });
      writeFileSync(
        join(checkout, "package.json"),
        JSON.stringify({ name: "@kitsunekode/kunai", version: "4.5.6" }),
      );
      writeFileSync(
        rc,
        '# >>> kunai installer >>>\nexport PATH="/old/bin:$PATH"\n# <<< kunai installer <<<\n',
      );
      installCommandShim(shimDir, "bun");
      installCommandShim(shimDir, "git");
      const env = withCommandPath(
        { ...sandbox.env, KUNAI_SOURCE_DIR: checkout, BUN_INSTALL_BIN: bunBin, SHELL: "/bin/zsh" },
        shimDir,
      );
      delete env.KUNAI_CONFIG_DIR;
      delete env.KUNAI_SKIP_PATH_UPDATE;
      const result = runInstallSh(["--method", "source", "--yes", "--skip-deps"], env);

      expect(result.status, result.stderr).toBe(0);
      const manifest = readInstallerManifest(defaultInstallShPaths(env).configDir);
      expect(manifest.launcherPath).toBe(join(bunBin, "kunai"));
      expect(readFileSync(rc, "utf8")).toContain(`export PATH='${bunBin}':"$PATH"`);
    } finally {
      sandbox.cleanup();
    }
  });

  test.each([
    ["mismatch", "4.5.7"],
    ["unverifiable", null],
  ] as const)("explicit npm %s fails before writing a manifest", (_label, observedVersion) => {
    const sandbox = createInstallerSandbox(`install-sh-npm-${_label}`);
    try {
      const shimDir = join(sandbox.root, "shims");
      const npmRoot = join(sandbox.root, "npm-root");
      mkdirSync(shimDir, { recursive: true });
      mkdirSync(join(npmRoot, "@kitsunekode", "kunai"), { recursive: true });
      if (observedVersion) {
        writeFileSync(
          join(npmRoot, "@kitsunekode", "kunai", "package.json"),
          JSON.stringify({ name: "@kitsunekode/kunai", version: observedVersion }),
        );
      }
      installCommandShim(shimDir, "node");
      installCommandShim(
        shimDir,
        "npm",
        '#!/bin/sh\ncase "$1 $2" in "root -g") echo "$KUNAI_NPM_ROOT" ;; "prefix -g") echo "$KUNAI_NPM_PREFIX" ;; esac\nexit 0\n',
      );

      const env: NodeJS.ProcessEnv = {
        ...sandbox.env,
        KUNAI_NPM_ROOT: npmRoot,
        KUNAI_NPM_PREFIX: join(sandbox.root, "npm-prefix"),
        PATH: `${shimDir}${delimiter}${sandbox.env.PATH ?? ""}`,
      };
      delete env.KUNAI_CONFIG_DIR;
      const result = runInstallSh(
        ["--method", "npm", "--version", "4.5.6", "--yes", "--skip-deps"],
        env,
      );

      expect(result.status).not.toBe(0);
      expect(existsSync(join(sandbox.root, "kunai", "install.json"))).toBe(false);
      expect(existsSync(join(sandbox.dataDir, "locks", "activation.lock"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });
});

/**
 * `ask` gates `sudo apt-get/pacman/dnf install`, so what it does with no
 * terminal is a privilege decision, not a UX one. Exercised directly because
 * `--dry-run` no longer skips this function — it prints the command —
 * so the no-terminal case is still exercised by extracting `ask` itself.
 *
 * Two separate traps, both of which defaulted to yes:
 *   - `-r /dev/tty` tests permission bits. The node is crw-rw-rw-, so it passes
 *     even with no controlling terminal, where opening it fails with ENXIO.
 *   - `read … || true` swallowed the failed read and fell through to the `y`
 *     default, so a prompt nobody could answer became consent.
 */
describe("install.sh consent without a terminal", () => {
  const setsid = Bun.which("setsid");
  const scriptBin = Bun.which("script");

  function askProbeSource(yes: 0 | 1): string {
    const source = readFileSync(INSTALL_SH, "utf8");
    const fn = /^ask\(\) \{[\s\S]*?^\}/m.exec(source)?.[0];
    if (!fn) throw new Error("could not extract ask() from install.sh");
    return [`warn() { echo "WARN: $*" >&2; }`, `YES=${yes}`, fn, `ask "Install mpv?" y`].join("\n");
  }

  function runAskWithoutControllingTerminal(yes: 0 | 1) {
    if (!setsid) throw new Error("setsid is unavailable");
    return spawnSync(setsid, ["bash", "-c", askProbeSource(yes)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 2_000,
    });
  }

  function runAskWithClosedPtyInput(yes: 0 | 1) {
    if (!scriptBin) throw new Error("script(1) is unavailable");
    const root = mkdtempSync(join(tmpdir(), "kunai-ask-"));
    const probePath = join(root, "ask-probe.sh");
    try {
      writeFileSync(probePath, askProbeSource(yes), { mode: 0o700 });
      const args =
        process.platform === "darwin"
          ? ["-q", "/dev/null", "bash", probePath]
          : ["-qfec", 'bash "$KUNAI_ASK_PROBE"', "/dev/null"];
      const env: NodeJS.ProcessEnv = { ...process.env };
      if (process.platform !== "darwin") env.KUNAI_ASK_PROBE = probePath;
      return spawnSync(scriptBin, args, {
        encoding: "utf8",
        env,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 2_000,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  test.skipIf(!setsid)(
    "requires setsid: no controlling terminal declines and explains --yes",
    () => {
      const result = runAskWithoutControllingTerminal(0);
      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("No terminal for: Install mpv?");
      expect(result.stderr).toContain("--yes");
    },
  );

  test.skipIf(!scriptBin)(
    "requires script(1): closed PTY input declines instead of defaulting to yes",
    () => {
      const result = runAskWithClosedPtyInput(0);
      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain("No reply for: Install mpv?");
    },
  );

  test.skipIf(!scriptBin)(
    "requires script(1): TMPDIR shell metacharacters do not change the probe",
    () => {
      const parent = mkdtempSync(join(tmpdir(), "kunai-ask-parent-"));
      let originalTmpDir: string | undefined;
      try {
        const hostileTmpDir = join(parent, "has spaces; false #");
        originalTmpDir = process.env.TMPDIR;
        mkdirSync(hostileTmpDir);
        process.env.TMPDIR = hostileTmpDir;
        expect(tmpdir()).toBe(hostileTmpDir);
        const result = runAskWithClosedPtyInput(0);
        expect(result.error).toBeUndefined();
        expect(result.signal).toBeNull();
        expect(result.status).not.toBe(0);
        expect(`${result.stdout}${result.stderr}`).toContain("No reply for: Install mpv?");
      } finally {
        if (originalTmpDir === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = originalTmpDir;
        rmSync(parent, { recursive: true, force: true });
      }
    },
  );

  test.skipIf(!scriptBin)("requires script(1): an explicit --yes is still consent", () => {
    const result = runAskWithClosedPtyInput(1);
    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(result.status).toBe(0);
  });
});

/** The last thing a new user sees, and the only one that starts a program. */
describe("install.sh offer to open Kunai", () => {
  async function offer(
    typed: string,
    options: { readonly yes?: 0 | 1; readonly ci?: string } = {},
  ) {
    const sandbox = createInstallerSandbox("install-sh-offer");
    try {
      const source = readFileSync(INSTALL_SH, "utf8");
      const body = /^offer_to_open\(\) \{[\s\S]*?^\}/m.exec(source)?.[0];
      if (!body) throw new Error("could not extract the offer from install.sh");
      const opened = join(sandbox.root, "opened");
      const launcher = join(sandbox.binDir, "kunai");
      mkdirSync(sandbox.binDir, { recursive: true });
      writeFileSync(launcher, `#!/bin/sh\ntouch '${opened}'\nexit 3\n`, { mode: 0o755 });
      const file = join(sandbox.root, "offer.sh");
      writeFileSync(
        file,
        [
          "set -euo pipefail",
          `METHOD=binary YES=${options.yes ?? 0} BIN_DIR='${sandbox.binDir}'`,
          `CI='${options.ci ?? ""}'`,
          body,
          "offer_to_open",
          "echo finished",
        ].join("\n"),
      );
      let said = "";
      const child = Bun.spawn(["bash", file], {
        env: sandbox.env,
        timeout: 10_000,
        terminal: {
          data: (_terminal, chunk) => {
            said += new TextDecoder().decode(chunk);
          },
        },
      });
      child.terminal?.write(typed);
      // A program that ends badly is not an install that failed.
      expect(await child.exited).toBe(0);
      return { said, opened: existsSync(opened) };
    } finally {
      rmSync(sandbox.root, { recursive: true, force: true });
    }
  }

  test.skipIf(process.platform === "win32")("Enter opens it and n does not", async () => {
    expect(await offer("\n")).toMatchObject({ opened: true });
    expect(await offer("n\n")).toMatchObject({ opened: false });
  });

  test.skipIf(process.platform === "win32")("--yes and CI are never asked", async () => {
    for (const quiet of [{ yes: 1 }, { ci: "true" }] as const) {
      const { said, opened } = await offer("\n", quiet);
      expect(said).not.toContain("Open Kunai now?");
      expect(opened).toBe(false);
    }
  });
});

/**
 * A script cannot change its parent shell's environment, so printing PATH
 * advice was the same as doing nothing for anyone who did not already have the
 * bin directory on PATH: the install reported success and `kunai` was not
 * found. These pin the writing behaviour against a throwaway HOME — never the
 * real one.
 */
describe("install.sh PATH persistence", () => {
  function runPathHint(
    home: string,
    options: { readonly dry?: 0 | 1; readonly skip?: 0 | 1; readonly shell?: string } = {},
  ): { status: number | null; stdout: string; stderr: string } {
    const source = readFileSync(INSTALL_SH, "utf8");
    const helpers = /^KUNAI_PATH_BLOCK_BEGIN=[\s\S]*?^path_hint\(\) \{[\s\S]*?^\}/m.exec(
      source,
    )?.[0];
    const shortPath = /^short_path\(\) \{[\s\S]*?^\}/m.exec(source)?.[0];
    if (!helpers || !shortPath) throw new Error("could not extract PATH helpers from install.sh");
    const script = [
      "HOST_OS=linux",
      `DRY=${options.dry ?? 0}`,
      `SKIP_PATH_UPDATE=${options.skip ?? 0}`,
      'info() { printf "> %s\\n" "$*"; }',
      'warn() { printf "! %s\\n" "$*"; }',
      shortPath,
      helpers,
      // A PATH deliberately missing the bin dir — the case that used to no-op.
      'PATH="/usr/bin:/bin"',
      'path_hint "$HOME/.local/bin"',
      'printf "activate with %s\\n" "${ACTIVATE_WITH:-nothing}"',
    ].join("\n");
    return spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: { HOME: home, SHELL: options.shell ?? "/bin/zsh", PATH: process.env.PATH ?? "" },
    });
  }

  test("writes the PATH line once, no matter how many times it runs", () => {
    const sandbox = createInstallerSandbox("install-sh-path");
    try {
      const home = sandbox.root;
      const rc = join(home, ".zshrc");
      writeFileSync(rc, '# my settings\nalias ll="ls -la"\n');

      const first = runPathHint(home);
      expect(first.status).toBe(0);
      runPathHint(home);
      runPathHint(home);

      const contents = readFileSync(rc, "utf8");
      expect(contents.match(/^# >>> kunai installer >>>$/gm)).toHaveLength(1);
      expect(contents.match(/^export PATH=/gm)).toHaveLength(1);
      // Appending must never cost the user what was already in the file.
      expect(contents).toContain('alias ll="ls -la"');
      expect(first.stdout).toContain("Added ~/.local/bin to PATH in ~/.zshrc.");
      // What makes it work in this window is said last, next to the command.
      expect(first.stdout).toContain(`activate with ${rc}`);
    } finally {
      sandbox.cleanup();
    }
  });

  test("--skip-path-update and --dry-run both leave the rc file alone", () => {
    const sandbox = createInstallerSandbox("install-sh-path-optout");
    try {
      const home = sandbox.root;
      runPathHint(home, { skip: 1 });
      expect(existsSync(join(home, ".zshrc"))).toBe(false);
      runPathHint(home, { dry: 1 });
      expect(existsSync(join(home, ".zshrc"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  /**
   * bash splits startup by shell kind: `.bashrc` for interactive non-login (a
   * Linux terminal emulator), `.bash_profile`/`.profile` for login (macOS
   * Terminal, `bash -l`, `su -`). Debian sources `.bashrc` from `.profile`,
   * which hides the split — Alpine and macOS do not. Writing only `.bashrc`
   * there left `kunai` missing from exactly the shell the user opens;
   * reproduced in a clean Alpine container before this covered both.
   */
  test("bash gets both the interactive and the login startup file", () => {
    const sandbox = createInstallerSandbox("install-sh-path-bash");
    try {
      const home = sandbox.root;
      expect(runPathHint(home, { shell: "/bin/bash" }).status).toBe(0);

      const bashrc = readFileSync(join(home, ".bashrc"), "utf8");
      const profile = readFileSync(join(home, ".profile"), "utf8");
      expect(bashrc).toContain("kunai installer");
      expect(profile).toContain("kunai installer");
    } finally {
      sandbox.cleanup();
    }
  });

  test("an existing .bash_profile is used instead of adding a second login file", () => {
    const sandbox = createInstallerSandbox("install-sh-path-bash-profile");
    try {
      const home = sandbox.root;
      writeFileSync(join(home, ".bash_profile"), "# existing\n");
      runPathHint(home, { shell: "/bin/bash" });

      expect(readFileSync(join(home, ".bash_profile"), "utf8")).toContain("kunai installer");
      // Two login files would apply the PATH line twice on a login shell.
      expect(existsSync(join(home, ".profile"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("fish gets its own conf.d file using fish_add_path", () => {
    const sandbox = createInstallerSandbox("install-sh-path-fish");
    try {
      const home = sandbox.root;
      runPathHint(home, { shell: "/usr/bin/fish" });
      const conf = join(home, ".config", "fish", "conf.d", "kunai.fish");
      expect(existsSync(conf)).toBe(true);
      // `export PATH=` is not fish syntax and would error on every shell start.
      expect(readFileSync(conf, "utf8")).toContain("fish_add_path");
    } finally {
      sandbox.cleanup();
    }
  });
});

/**
 * A PATH conflict is reported by shelling out to the manager that owns the
 * competing install. The mapping used to test only the winner against npm and
 * bun, so a winner from any other manager — fnm shims one under
 * /run/user/…/fnm_multishells — printed a "fix it" header with nothing under
 * it. These pin that every recognised layout yields a runnable line and that an
 * unrecognised one still names the path.
 */
describe("install.sh PATH conflict remediation", () => {
  function remedyFor(entry: string): string {
    const script = [
      'KUNAI_PACKAGE="@kitsunekode/kunai"',
      `eval "$(sed -n '/^path_conflict_remedy() {/,/^}/p' ${JSON.stringify(INSTALL_SH)})"`,
      `path_conflict_remedy ${JSON.stringify(entry)}`,
    ].join("\n");
    const result = spawnSync("bash", ["-c", script], { encoding: "utf8" });
    expect(result.status).toBe(0);
    return result.stdout.trim();
  }

  test("a node version manager shim maps to the npm removal", () => {
    // The exact path shape that produced an empty remediation list.
    expect(remedyFor("/run/user/1000/fnm_multishells/697191_1788348965165/bin/kunai")).toBe(
      "npm uninstall -g @kitsunekode/kunai",
    );
    expect(remedyFor("/home/u/.nvm/versions/node/v22.0.0/bin/kunai")).toBe(
      "npm uninstall -g @kitsunekode/kunai",
    );
  });

  test("each supported manager maps to its own removal command", () => {
    expect(remedyFor("/home/u/.bun/bin/kunai")).toBe("bun remove --global @kitsunekode/kunai");
    expect(remedyFor("/usr/lib/node_modules/@kitsunekode/kunai/bin/kunai")).toBe(
      "npm uninstall -g @kitsunekode/kunai",
    );
    expect(remedyFor("/home/u/.local/share/pnpm/kunai")).toBe(
      "pnpm remove --global @kitsunekode/kunai",
    );
    expect(remedyFor("/home/u/.yarn/bin/kunai")).toBe("yarn global remove @kitsunekode/kunai");
    expect(remedyFor("/opt/homebrew/bin/kunai")).toBe("brew uninstall kunai");
  });

  test("an unrecognised install still yields an actionable line naming its path", () => {
    // The fallback is what keeps the header from standing alone: every entry
    // produces something, so the list is never empty.
    expect(remedyFor("/usr/local/bin/kunai")).toBe("# remove or rename /usr/local/bin/kunai");
    expect(remedyFor("/some/unknown/place/kunai")).not.toBe("");
  });
});

/**
 * Optional dependencies are offered, never imposed. The previous flow ran
 * `sudo pacman -S --noconfirm` / `sudo apt-get install -y` from a prompt that
 * defaulted to yes, so a script piped from the internet became root and
 * installed packages without the user or the package manager confirming
 * anything. These pin the three properties that replaced it.
 */
describe("install.sh optional dependency consent", () => {
  function evalInstallSh(body: string, extraDefs = ""): string {
    const script = [
      "set -euo pipefail",
      "info() { printf '> %s\\n' \"$*\"; }",
      "warn() { printf '! %s\\n' \"$*\"; }",
      "run() { printf '[RAN] %s\\n' \"$*\"; }",
      `eval "$(sed -n '/^dependency_install_command() {/,/^}/p' ${JSON.stringify(INSTALL_SH)})"`,
      `eval "$(sed -n '/^have_vlc() {/,/^}/p' ${JSON.stringify(INSTALL_SH)})"`,
      `eval "$(sed -n '/^missing_dependencies() {/,/^}/p' ${JSON.stringify(INSTALL_SH)})"`,
      `eval "$(sed -n '/^install_optional_deps() {/,/^}/p' ${JSON.stringify(INSTALL_SH)})"`,
      extraDefs,
      body,
    ].join("\n");
    const setsid = Bun.which("setsid");
    const result = setsid
      ? spawnSync(setsid, ["bash", "-c", script], { encoding: "utf8" })
      : spawnSync("bash", ["-c", script], { encoding: "utf8" });
    expect(result.stderr, result.stderr).not.toContain("syntax error");
    return `${result.stdout}${result.stderr}`;
  }

  test("each supported package manager maps to its own install command", () => {
    const seen: Record<string, string> = {};
    for (const manager of ["brew", "port", "pacman", "apt-get", "dnf", "zypper", "apk"]) {
      seen[manager] = evalInstallSh(
        "dependency_install_command mpv yt-dlp",
        `have() { [[ "$1" == ${JSON.stringify(manager)} ]]; }`,
      ).trim();
    }

    expect(seen["brew"]).toBe("brew install mpv yt-dlp");
    expect(seen["port"]).toBe("sudo port install mpv yt-dlp");
    expect(seen["pacman"]).toBe("sudo pacman -S --needed mpv yt-dlp");
    expect(seen["apt-get"]).toBe("sudo apt-get install mpv yt-dlp");
    expect(seen["dnf"]).toBe("sudo dnf install mpv yt-dlp");
    expect(seen["zypper"]).toBe("sudo zypper install mpv yt-dlp");
    expect(seen["apk"]).toBe("sudo apk add mpv yt-dlp");
  });

  test("no command silences the package manager's own confirmation", () => {
    // `--noconfirm` / `-y` are what turned one keystroke into an unattended
    // root install. The accepted path must still be gated by the manager.
    for (const manager of ["pacman", "apt-get", "dnf", "zypper"]) {
      const command = evalInstallSh(
        "dependency_install_command mpv",
        `have() { [[ "$1" == ${JSON.stringify(manager)} ]]; }`,
      );
      expect(command).not.toContain("--noconfirm");
      expect(command).not.toMatch(/\s-y(\s|$)/);
    }
  });

  test("install_optional_deps does not use bash 4+ builtins (macOS /bin/bash is 3.2)", () => {
    // macOS CLI parity failed these consent tests with:
    //   bash: line 10: mapfile: command not found
    // The mapping tests above extract functions and run them under `bash -c`,
    // which on macos-14 is /bin/bash 3.2. Linux CI cannot see that unless
    // the source itself is gated.
    const source = readFileSync(INSTALL_SH, "utf8");
    const fn = /^install_optional_deps\(\) \{[\s\S]*?^\}$/m.exec(source)?.[0];
    expect(fn, "could not extract install_optional_deps").toBeTruthy();
    const executable = fn!
      .split("\n")
      .filter((line) => !/^\s*#/.test(line))
      .join("\n");
    expect(executable).not.toMatch(/\bmapfile\b/);
    expect(executable).not.toMatch(/\breadarray\b/);
  });

  test("an already-installed dependency is neither offered nor reported missing", () => {
    const output = evalInstallSh(
      "SKIP_DEPS=0; DRY=0; YES=0; install_optional_deps",
      'have() { case "$1" in mpv|yt-dlp|pacman) return 0;; *) return 1;; esac; }',
    );
    expect(output).toContain("already installed");
    expect(output).not.toContain("This will run");
    expect(output).not.toContain("[RAN]");
  });

  test("a machine with neither player is told so, with both named", () => {
    const output = evalInstallSh(
      "SKIP_DEPS=0; DRY=1; YES=0; install_optional_deps",
      'have() { case "$1" in pacman) return 0;; *) return 1;; esac; }; HOME=/nonexistent',
    );
    expect(output).toContain("No video player found — Kunai needs mpv or VLC to play anything.");
  });

  test("a VLC-only machine is not told that nothing can play", () => {
    const output = evalInstallSh(
      "SKIP_DEPS=0; DRY=1; YES=0; install_optional_deps",
      'have() { case "$1" in vlc|pacman) return 0;; *) return 1;; esac; }',
    );
    expect(output).toContain("Kunai will play in VLC");
    expect(output).not.toContain("No video player found");
    expect(output).not.toContain("needs it to play anything");
  });

  test("--yes, --dry-run, and a run with no terminal print the command instead of escalating", () => {
    for (const setup of ["YES=1; DRY=0", "YES=0; DRY=0", "YES=0; DRY=1"]) {
      const output = evalInstallSh(
        `SKIP_DEPS=0; ${setup}; install_optional_deps </dev/null`,
        'have() { [[ "$1" == pacman ]]; }',
      );
      // Consent to install Kunai is not consent to become root, and a dry-run
      // must still show the planned command — same branch as install.ps1.
      expect(output).not.toContain("[RAN]");
      expect(output).toContain("sudo pacman -S --needed mpv yt-dlp");
      // The verb has to match the next step: this process will not run apt/pacman.
      expect(output).not.toContain("This will run");
      expect(output).toContain("Run this to install them:");
      expect(output.split("sudo pacman -S --needed mpv yt-dlp").length - 1).toBe(1);
    }
  });
});

// ---------------------------------------------------------------------------
// Dedicated profile contract (KUNAI_CONFIG_DIR). These run the real script
// against freshProfile sandboxes — no marker is pre-seeded — so the only
// layout inputs are the profile env and the sandboxed filesystem.
// ---------------------------------------------------------------------------

describe("install.sh dedicated profile contract", () => {
  const dryRun = ["--dry-run", "--yes", "--skip-deps", "--version", "9.8.7"];

  test.each([false, true])(
    "a profile-only dry run reports the derived layout and writes nothing (precreate=%s)",
    (precreate) => {
      const sandbox = createInstallerSandbox("install-sh-profile-dry", { freshProfile: true });
      try {
        if (precreate) mkdirSync(sandbox.profileDir);
        const result = runInstallSh(dryRun, profileOnlyInstallerEnv(sandbox.env));
        expect(result.status).toBe(0);
        const out = `${result.stdout}${result.stderr}`;
        expect(out).toContain(join(sandbox.profileDir, "config", "install.json"));
        expect(out).toContain(join(sandbox.profileDir, "data", "versions"));
        expect(out).toContain(join(sandbox.profileDir, "bin", "kunai"));
        // PATH convenience only, never an rc-file edit — the wrapper binds
        // its own profile.
        expect(out).toContain("PATH was not changed");
        expect(out).toContain("export PATH=");
        // A dry run creates nothing: an absent root stays absent, a pre-created
        // empty root stays empty and unmarked.
        expect(existsSync(sandbox.profileDir)).toBe(precreate);
        expect(existsSync(join(sandbox.profileDir, ".kunai-profile"))).toBe(false);
        expect(existsSync(join(sandbox.root, ".bashrc"))).toBe(false);
        expect(existsSync(join(sandbox.root, ".profile"))).toBe(false);
        expect(existsSync(join(sandbox.root, ".bash_profile"))).toBe(false);
      } finally {
        sandbox.cleanup();
      }
    },
  );

  test.each([
    ["rel/p", "rel/p"],
    ["", ""],
    [" /profile", " /profile"],
    ["/bad\\name\nprofile", "/bad\\name?profile"],
    ["/bad\fprofile", "/bad?profile"],
  ])("a malformed KUNAI_CONFIG_DIR (%j) is refused before any write", (value, display) => {
    const sandbox = createInstallerSandbox("install-sh-profile-bad", { freshProfile: true });
    try {
      const env = { ...profileOnlyInstallerEnv(sandbox.env), KUNAI_CONFIG_DIR: value };
      const result = runInstallSh(dryRun, env);
      expect(result.status).toBe(2);
      expect(`${result.stdout}${result.stderr}`).toContain("absolute path");
      expect(result.stderr).toContain(`KUNAI_CONFIG_DIR=${display} must be an absolute path`);
      expect(existsSync(join(sandbox.profileDir, ".kunai-profile"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test.each([
    ["KUNAI_DATA_DIR", "data"],
    ["KUNAI_DATA_DIR", ""],
    ["KUNAI_CACHE_DIR", "cache"],
    ["KUNAI_CACHE_DIR", ""],
  ])("a %s override that names no derived dir (%j) is refused", (key, value) => {
    const sandbox = createInstallerSandbox("install-sh-profile-split", { freshProfile: true });
    try {
      const env = {
        ...profileOnlyInstallerEnv(sandbox.env),
        [key]: value === "" ? "" : join(sandbox.root, value),
      };
      const result = runInstallSh(dryRun, env);
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain("KUNAI_");
    } finally {
      sandbox.cleanup();
    }
  });

  test("a KUNAI_BIN_DIR outside the profile is refused before any write", () => {
    const sandbox = createInstallerSandbox("install-sh-profile-extbin", { freshProfile: true });
    try {
      const env = {
        ...profileOnlyInstallerEnv(sandbox.env),
        KUNAI_BIN_DIR: join(sandbox.root, ".local", "bin"),
      };
      const result = runInstallSh(dryRun, env);
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain("KUNAI_BIN_DIR");
      expect(existsSync(sandbox.profileDir)).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("data/cache overrides equal to the derived dirs are accepted after normalization", () => {
    const sandbox = createInstallerSandbox("install-sh-profile-derived", { freshProfile: true });
    try {
      const env = {
        ...profileOnlyInstallerEnv(sandbox.env),
        KUNAI_DATA_DIR: join(sandbox.profileDir, "data", "..", "data"),
        KUNAI_CACHE_DIR: join(sandbox.profileDir, "cache") + "/",
      };
      const result = runInstallSh(dryRun, env);
      expect(result.status).toBe(0);
      expect(existsSync(sandbox.profileDir)).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("a marker whose bytes differ by an embedded NUL is not ownership", () => {
    const sandbox = createInstallerSandbox("install-sh-profile-nul", { freshProfile: true });
    try {
      mkdirSync(sandbox.profileDir, { recursive: true });
      writeFileSync(
        join(sandbox.profileDir, ".kunai-profile"),
        Buffer.from("kunai-profile-v1\0\n"),
      );
      const result = runInstallSh(dryRun, profileOnlyInstallerEnv(sandbox.env));
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain(".kunai-profile");
    } finally {
      sandbox.cleanup();
    }
  });

  test("a nonempty root without a marker is refused and never adopted", () => {
    const sandbox = createInstallerSandbox("install-sh-profile-unmarked", { freshProfile: true });
    try {
      mkdirSync(sandbox.profileDir, { recursive: true });
      const sentinel = join(sandbox.profileDir, "unrelated.txt");
      writeFileSync(sentinel, "not kunai\n");
      const result = runInstallSh(dryRun, profileOnlyInstallerEnv(sandbox.env));
      expect(result.status).toBe(2);
      expect(`${result.stdout}${result.stderr}`).toContain(".kunai-profile");
      expect(readFileSync(sentinel, "utf8")).toBe("not kunai\n");
      expect(existsSync(join(sandbox.profileDir, ".kunai-profile"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("hidden files and dangling links count as nonempty unmarked roots", () => {
    const sandbox = createInstallerSandbox("install-sh-profile-hidden", { freshProfile: true });
    try {
      // A dotfile the old `*` glob could miss is still foreign content.
      mkdirSync(sandbox.profileDir, { recursive: true });
      writeFileSync(join(sandbox.profileDir, ".hidden"), "not kunai\n");
      const result = runInstallSh(dryRun, profileOnlyInstallerEnv(sandbox.env));
      expect(result.status).toBe(2);
      expect(`${result.stdout}${result.stderr}`).toContain(".kunai-profile");
      expect(existsSync(join(sandbox.profileDir, ".kunai-profile"))).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test.skipIf(process.platform === "win32")(
    "a dangling symlink in an unmarked root is refused, not treated as empty",
    () => {
      const sandbox = createInstallerSandbox("install-sh-profile-dangling", {
        freshProfile: true,
      });
      try {
        mkdirSync(sandbox.profileDir, { recursive: true });
        symlinkSync(join(sandbox.profileDir, "gone"), join(sandbox.profileDir, "dangling"));
        const result = runInstallSh(dryRun, profileOnlyInstallerEnv(sandbox.env));
        expect(result.status).toBe(2);
        expect(`${result.stdout}${result.stderr}`).toContain(".kunai-profile");
        expect(existsSync(join(sandbox.profileDir, ".kunai-profile"))).toBe(false);
      } finally {
        sandbox.cleanup();
      }
    },
  );

  test.each([
    ["the home directory", (s: ReturnType<typeof createInstallerSandbox>) => s.root],
    ["an ancestor of home", (s: ReturnType<typeof createInstallerSandbox>) => dirname(s.root)],
    [
      "a platform-default Kunai directory",
      (s: ReturnType<typeof createInstallerSandbox>) => defaultInstallShPaths(s.env).configDir,
    ],
  ])("a hazardous profile root (%s) is refused", (_label, pick) => {
    const sandbox = createInstallerSandbox("install-sh-profile-hazard", { freshProfile: true });
    try {
      const env = { ...profileOnlyInstallerEnv(sandbox.env), KUNAI_CONFIG_DIR: pick(sandbox) };
      const result = runInstallSh(dryRun, env);
      expect(result.status).toBe(2);
      expect(`${result.stdout}${result.stderr}`).toContain("KUNAI_CONFIG_DIR");
    } finally {
      sandbox.cleanup();
    }
  });

  test("installs, upgrades and purges a real profile without touching account-wide roots", async () => {
    const asset = hostInstallShAsset();
    // Signed fixture payloads: no args prints the version; with args they hand
    // off to the real CLI so `upgrade`/`rollback`/`uninstall` run through the
    // actual profile wrapper without KUNAI_CONFIG_DIR in the invoking shell.
    const fixtureBody = (version: string) =>
      `#!/bin/sh\nif [ "$#" -eq 0 ]; then printf '%s\\n' '${version}'; else exec "$KUNAI_FIXTURE_BUN" "$KUNAI_FIXTURE_CLI" "$@"; fi\n`;
    const v1Body = fixtureBody("9.8.7");
    const v2Body = fixtureBody("9.8.8");
    const sumsFor = (body: string) =>
      `${createHash("sha256").update(body).digest("hex")}  ${asset}\n`;

    const sandbox = createInstallerSandbox("install-sh-profile lifecycle", { freshProfile: true });
    const bashrc = join(sandbox.root, ".bashrc");
    const loginRc = join(sandbox.root, ".profile");
    writeFileSync(bashrc, "# fixture bashrc\n");
    writeFileSync(loginRc, "# fixture profile\n");
    // A fake account-wide Kunai dir outside the profile must survive untouched.
    const defaultSentinel =
      process.platform === "darwin"
        ? join(sandbox.root, "Library", "Application Support", "kunai", "sentinel.txt")
        : join(sandbox.root, "kunai", "sentinel.txt");
    mkdirSync(dirname(defaultSentinel), { recursive: true });
    writeFileSync(defaultSentinel, "default profile\n");
    const markerPath = join(sandbox.profileDir, ".kunai-profile");
    const launcher = join(sandbox.profileDir, "bin", "kunai");

    const fixtureEnv = {
      KUNAI_FIXTURE_BUN: process.execPath,
      KUNAI_FIXTURE_CLI: join(REPO_ROOT, "apps/cli/src/main.ts"),
    };
    // Invoke the installed wrapper itself — it derives KUNAI_CONFIG_DIR from
    // its own directory, so the caller's env carries no profile variable.
    const runKunai = async (args: string[], env: NodeJS.ProcessEnv) => {
      const wrapperEnv: NodeJS.ProcessEnv = { ...env, ...fixtureEnv };
      delete wrapperEnv.KUNAI_CONFIG_DIR;
      const proc = Bun.spawn([launcher, ...args], {
        env: wrapperEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, status] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { status, stdout, stderr };
    };
    const launcherVersion = async () => {
      const { status, stdout } = await runKunai([], { ...sandbox.env });
      return { status, stdout: stdout.trim() };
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
          const env = {
            ...profileOnlyInstallerEnv(sandbox.env),
            ...fixtureEnv,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_RELEASES_API: `${baseUrl}/latest`,
            // Explicit so the PATH/rc branch reads bash, not a leaked login shell.
            SHELL: "/bin/bash",
          };

          mkdirSync(sandbox.profileDir, { recursive: true });
          const install = await runInstallShAsync(
            ["--yes", "--skip-deps", "--version", "9.8.7"],
            env,
          );
          expect(install.status, `${install.stdout}--ERR--${install.stderr}`).toBe(0);
          expect(`${install.stdout}${install.stderr}`).toContain("PATH was not changed");
          // The sandbox label contains a space, so the profile footer must
          // print shell-escaped (%q) wrapper invocation lines a user can paste.
          const escapedLauncher = launcher.replaceAll(" ", "\\ ");
          expect(`${install.stdout}${install.stderr}`).toContain(`${escapedLauncher} upgrade`);

          expect(readFileSync(markerPath, "utf8")).toBe("kunai-profile-v1\n");
          expect(readFileSync(bashrc, "utf8")).toBe("# fixture bashrc\n");
          expect(readFileSync(loginRc, "utf8")).toBe("# fixture profile\n");
          expect(await launcherVersion()).toEqual({ status: 0, stdout: "9.8.7" });

          const sibling = join(sandbox.profileDir, "keep-me.txt");
          writeFileSync(sibling, "unrelated\n");
          // Managed sentinels the purge must remove.
          writeFileSync(join(sandbox.profileDir, "data", "kunai-data.sqlite"), "sqlite\n");
          mkdirSync(join(sandbox.profileDir, "tmp"), { recursive: true });
          writeFileSync(join(sandbox.profileDir, "tmp", "scratch"), "tmp\n");

          const upgrade = await runKunai(["upgrade"], env);
          expect(`${upgrade.stdout}${upgrade.stderr}`).toContain("9.8.8");
          expect(upgrade.status).toBe(0);
          expect(await launcherVersion()).toEqual({ status: 0, stdout: "9.8.8" });
          const manifest = readInstallerManifest(sandbox.configDir);
          expect(manifest.activeVersion).toBe("9.8.8");

          const rollback = await runKunai(["rollback"], env);
          expect(rollback.status).toBe(0);
          expect(await launcherVersion()).toEqual({ status: 0, stdout: "9.8.7" });

          const uninstall = await runKunai(["uninstall", "--purge"], env);
          expect(uninstall.status).toBe(0);

          expect(existsSync(launcher)).toBe(false);
          expect(existsSync(join(sandbox.profileDir, "data"))).toBe(false);
          expect(existsSync(join(sandbox.profileDir, "cache"))).toBe(false);
          expect(existsSync(join(sandbox.profileDir, "config"))).toBe(false);
          expect(existsSync(join(sandbox.profileDir, "tmp"))).toBe(false);
          // The profile root, its marker, unrelated siblings, the account-wide
          // dir, and the rc files all survive a purge.
          expect(readFileSync(markerPath, "utf8")).toBe("kunai-profile-v1\n");
          expect(readFileSync(sibling, "utf8")).toBe("unrelated\n");
          expect(readFileSync(defaultSentinel, "utf8")).toBe("default profile\n");
          expect(readFileSync(bashrc, "utf8")).toBe("# fixture bashrc\n");
          expect(readFileSync(loginRc, "utf8")).toBe("# fixture profile\n");
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("kunai uninstall --purge refuses an unmarked nonempty root and mutates nothing", async () => {
    const sandbox = createInstallerSandbox("install-sh-profile-refuse", { freshProfile: true });
    const markerPath = join(sandbox.profileDir, ".kunai-profile");
    const sentinels = [
      join(sandbox.profileDir, "config", "install.json"),
      join(sandbox.profileDir, "data", "kunai-data.sqlite"),
      join(sandbox.profileDir, "tmp", "scratch"),
    ];
    for (const sentinel of sentinels) {
      mkdirSync(dirname(sentinel), { recursive: true });
      writeFileSync(sentinel, "sentinel\n");
    }
    try {
      const proc = Bun.spawn(
        [process.execPath, join(REPO_ROOT, "apps/cli/src/main.ts"), "uninstall", "--purge"],
        {
          env: profileOnlyInstallerEnv(sandbox.env),
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const [, stderr, status] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      // DesktopProfileError — unowned profile roots exit 2, distinct from a
      // generic failure.
      expect(status).toBe(2);
      expect(stderr).toContain(".kunai-profile");
      expect(existsSync(markerPath)).toBe(false);
      for (const sentinel of sentinels) {
        expect(readFileSync(sentinel, "utf8")).toBe("sentinel\n");
      }
    } finally {
      sandbox.cleanup();
    }
  });
});
