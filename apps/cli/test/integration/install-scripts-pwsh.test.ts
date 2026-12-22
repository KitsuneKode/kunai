import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

import { createReleaseArchive } from "../../scripts/build-release-archives";
import {
  readInstallerManifest,
  readInstallerVersionMetadata,
  describePwsh,
  DEFAULT_SHELL_ROOT,
  runInstallPs1,
  runActivationProtocolProbe,
  runInstallPs1Async,
  hostWindowsAsset,
  hostWindowsTarget,
} from "./helpers/install-pwsh-harness";
import {
  createInstallerSandbox,
  installCommandShim,
  withReleaseFixture,
  type ReleaseFixtureRoute,
} from "./helpers/installer-script-harness";

afterAll(() => {
  rmSync(DEFAULT_SHELL_ROOT, { recursive: true, force: true });
});

function rewriteZipNames(archive: Uint8Array, replacement: string): Uint8Array {
  const output = new Uint8Array(archive);
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const localNameLength = view.getUint16(26, true);
  const name = new TextEncoder().encode(
    replacement.padEnd(localNameLength, "x").slice(0, localNameLength),
  );
  output.set(name, 30);
  const centralOffset = 30 + localNameLength + view.getUint32(18, true);
  output.set(name, centralOffset + 46);
  return output;
}

function rewriteZipLocalName(archive: Uint8Array, replacement: string): Uint8Array {
  const output = new Uint8Array(archive);
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const localNameLength = view.getUint16(26, true);
  const name = new TextEncoder().encode(
    replacement.padEnd(localNameLength, "x").slice(0, localNameLength),
  );
  output.set(name, 30);
  return output;
}

function prefixZipArchive(archive: Uint8Array): Uint8Array {
  const source = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const centralOffset = 30 + source.getUint16(26, true) + source.getUint32(18, true);
  const output = new Uint8Array(archive.length + 1);
  output[0] = 0x0a;
  output.set(archive, 1);
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  view.setUint32(centralOffset + 1 + 42, 1, true);
  view.setUint32(output.length - 22 + 16, centralOffset + 1, true);
  return output;
}

function appendZipTrailingData(archive: Uint8Array): Uint8Array {
  const output = new Uint8Array(archive.length + 1);
  output.set(archive);
  output[archive.length] = 0x0a;
  return output;
}

function invalidZipArchive(
  kind:
    | "absolute"
    | "case-variant"
    | "corrupt"
    | "crc"
    | "extra"
    | "local-traversal"
    | "missing"
    | "prefix"
    | "reparse"
    | "symlink"
    | "trailing"
    | "traversal"
    | "wrong",
  canonical: Uint8Array,
): Uint8Array {
  if (kind === "corrupt") return new TextEncoder().encode("not-a-zip-archive");
  if (kind === "missing") {
    const empty = new Uint8Array(22);
    new DataView(empty.buffer).setUint32(0, 0x06054b50, true);
    return empty;
  }
  if (kind === "absolute") return rewriteZipNames(canonical, "C:\\kunai.exe");
  if (kind === "case-variant") {
    const view = new DataView(canonical.buffer, canonical.byteOffset, canonical.byteLength);
    const localNameLength = view.getUint16(26, true);
    const current = new TextDecoder().decode(canonical.subarray(30, 30 + localNameLength));
    return rewriteZipNames(canonical, current.toUpperCase());
  }
  if (kind === "local-traversal") return rewriteZipLocalName(canonical, "../evil.exe");
  if (kind === "prefix") return prefixZipArchive(canonical);
  if (kind === "trailing") return appendZipTrailingData(canonical);
  if (kind === "traversal") return rewriteZipNames(canonical, "../kunai.exe");
  if (kind === "wrong") return rewriteZipNames(canonical, "wrong.exe");
  const output = new Uint8Array(canonical);
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const centralOffset = 30 + view.getUint16(26, true) + view.getUint32(18, true);
  if (kind === "crc") {
    const invalidCrc = (view.getUint32(14, true) ^ 1) >>> 0;
    view.setUint32(14, invalidCrc, true);
    view.setUint32(centralOffset + 16, invalidCrc, true);
    return output;
  }
  if (kind === "extra") {
    view.setUint16(output.length - 14, 2, true);
    view.setUint16(output.length - 12, 2, true);
    return output;
  }
  const attributes = view.getUint32(centralOffset + 38, true);
  view.setUint32(
    centralOffset + 38,
    kind === "symlink" ? (0o120777 << 16) >>> 0 : attributes | 0x400,
    true,
  );
  return output;
}

describePwsh("install.ps1 dry-run", () => {
  test("prints the binary install plan without downloading", () => {
    const result = runInstallPs1(["-DryRun", "-Yes", "-SkipDeps"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Kunai installer");
    expect(result.stdout).toContain(
      "Skipping optional dependencies (mpv, yt-dlp, curl-impersonate).",
    );
    expect(result.stdout).toContain("Downloading kunai-windows-");
    expect(result.stdout).toContain("versions");
    expect(result.stdout).toContain("[dry-run]");
    expect(result.stderr).toBe("");
  });

  test("honors pinned -Version in dry-run output", () => {
    const result = runInstallPs1(["-DryRun", "-Yes", "-SkipDeps", "-Version", "9.8.7"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("v9.8.7");
  });

  test("dry-run is side-effect-free — creates no sandbox directories", () => {
    const sandbox = createInstallerSandbox("install-ps1-dry");
    try {
      const result = runInstallPs1(
        ["-DryRun", "-Yes", "-SkipDeps", "-Version", "9.8.7"],
        sandbox.env,
      );
      expect(result.status).toBe(0);
      expect(existsSync(sandbox.binDir)).toBe(false);
      expect(existsSync(sandbox.dataDir)).toBe(false);
      expect(existsSync(sandbox.configDir)).toBe(false);
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects -Uninstall — use kunai uninstall instead", () => {
    const uninstall = runInstallPs1(["-Uninstall"]);
    expect(uninstall.status).not.toBe(0);
    expect(`${uninstall.stderr}${uninstall.stdout}`).toMatch(/Uninstall|parameter/i);
  });

  test("rejects -Upgrade — use kunai upgrade instead", () => {
    const upgrade = runInstallPs1(["-Upgrade"]);
    expect(upgrade.status).not.toBe(0);
    expect(`${upgrade.stderr}${upgrade.stdout}`).toMatch(/Upgrade|parameter/i);
  });

  test("dry-run dependency plan reaches both mpv and yt-dlp when winget is present", () => {
    const sandbox = createInstallerSandbox("install-ps1-deps");
    installCommandShim(sandbox.root, "winget");
    try {
      // Deliberately no -SkipDeps: this case exists to prove the dependency plan
      // is reached. -DryRun keeps it a plan, so no winget process is spawned.
      //
      // The PATH is the shim directory ALONE. `withCommandPath` prepends to the
      // inherited PATH, which leaves the developer's real mpv and yt-dlp
      // visible -- and the installer now checks before it offers, so on such a
      // machine there is correctly nothing to plan and this test saw only the
      // curl branch. Isolating the PATH is what makes "missing" true here.
      // pwsh still has to be resolvable, so its own directory stays -- but
      // nothing else does, which is what keeps a developer's real mpv out of
      // the run.
      const pwshDir = dirname(
        spawnSync("pwsh", ["-NoProfile", "-Command", "(Get-Process -Id $PID).Path"], {
          encoding: "utf8",
        }).stdout.trim(),
      );
      const shimOnlyEnv: NodeJS.ProcessEnv = { ...sandbox.env };
      for (const key of Object.keys(shimOnlyEnv)) {
        if (key.toLowerCase() === "path") delete shimOnlyEnv[key];
      }
      shimOnlyEnv[process.platform === "win32" ? "Path" : "PATH"] = [sandbox.root, pwshDir].join(
        delimiter,
      );

      const result = runInstallPs1(["-DryRun", "-Yes", "-Version", "9.8.7"], shimOnlyEnv);

      expect(result.status).toBe(0);
      // mpv.net ships mpvnet.exe; Kunai probes for `mpv`. See the winget id note
      // in install.ps1 — this asserts the installer stays on real mpv.
      expect(result.stdout).toContain("winget install --id mpv-player.mpv-CI.MSVC -e");
      expect(result.stdout).not.toContain("mpv.net");
      if (process.platform === "win32") {
        // Windows one-click path: portable GitHub binaries, not the ambiguous
        // `winget install yt-dlp` that matches a Microsoft Store listing.
        expect(result.stdout).toContain("yt-dlp.exe");
        expect(result.stdout).toContain("curl-impersonate");
        expect(result.stdout).not.toMatch(/winget install yt-dlp(?:\s|$)/);
      } else {
        // Linux pwsh harness: $OnWindows is false, so the winget fallback is
        // what the dry-run prints. The id must still be exact.
        expect(result.stdout).toContain("winget install --id yt-dlp.yt-dlp -e");
      }
    } finally {
      sandbox.cleanup();
    }
  });
});

describePwsh("install.ps1 activation identity", () => {
  test.each([
    { timeoutMs: 40, pollMs: 10000, expectedSleeps: [40] },
    { timeoutMs: 40, pollMs: 5, expectedSleeps: [5] },
    { timeoutMs: 0, pollMs: 10000, expectedSleeps: [] },
  ])(
    "requests bounded activation sleeps for timeout=$timeoutMs and poll=$pollMs",
    ({ timeoutMs, pollMs, expectedSleeps }) => {
      const result = runActivationProtocolProbe(String.raw`
      $script:ActivationLockTimeoutMs = ${timeoutMs}
      $script:ActivationLockPollMs = ${pollMs}
      $script:requestedSleeps = [System.Collections.Generic.List[int]]::new()
      function Start-Sleep { param([int]$Milliseconds) $script:requestedSleeps.Add($Milliseconds) }
      # A stopped stopwatch keeps elapsed time exactly zero. Observe the real
      # protocol's requested delay without sleeping or timing process cleanup.
      $timer = [System.Diagnostics.Stopwatch]::new()
      Wait-ActivationLockPoll $timer
      ConvertTo-Json -Compress -InputObject @($script:requestedSleeps)
    `);

      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout.trim())).toEqual(expectedSleeps);
    },
  );

  test("treats a case-only raw successor as changed during reclaim", () => {
    const result = runActivationProtocolProbe(String.raw`
      $lockPath = Join-Path $env:KUNAI_DATA_DIR 'locks/activation.lock'
      New-Item -ItemType Directory -Force -Path (Split-Path $lockPath) | Out-Null
      $record = [ordered]@{
        schemaVersion = 1
        scope = 'activation'
        pid = 2147483646
        version = '1.0.0'
        execPath = 'old-installer'
        ownerId = 'case-owner'
        acquiredAt = '2020-01-01T00:00:00.000Z'
        hostname = (Get-ActivationLockHostname)
        processStartId = $null
      }
      $observedRaw = (($record | ConvertTo-Json -Compress) + [Environment]::NewLine)
      $actualRaw = $observedRaw.Replace('case-owner', 'CASE-OWNER')
      [System.IO.File]::WriteAllText($lockPath, $actualRaw, (New-Object System.Text.UTF8Encoding $false))
      $successorBytes = (New-Object System.Text.UTF8Encoding $false).GetBytes(
        $observedRaw.Replace('case-owner', 'successor-owner')
      )
      $timer = [System.Diagnostics.Stopwatch]::StartNew()
      $reclaimed = Move-ActivationLockToQuarantine $lockPath $observedRaw $false 'probe-owner' $successorBytes $timer
      $remaining = [System.IO.File]::ReadAllText($lockPath)
      Write-Output ("{0}|{1}" -f $reclaimed, $remaining.Contains('CASE-OWNER'))
    `);

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("False|True");
  });

  test("does not release a case-only different owner token", () => {
    const result = runActivationProtocolProbe(String.raw`
      $lockPath = Join-Path $env:KUNAI_DATA_DIR 'locks/activation.lock'
      New-Item -ItemType Directory -Force -Path (Split-Path $lockPath) | Out-Null
      $record = [ordered]@{
        schemaVersion = 1
        scope = 'activation'
        pid = $PID
        version = '1.0.0'
        execPath = 'current-installer'
        ownerId = 'CaseOwner'
        acquiredAt = '2020-01-01T00:00:00.000Z'
        hostname = (Get-ActivationLockHostname)
        processStartId = $null
      }
      [System.IO.File]::WriteAllText(
        $lockPath,
        (($record | ConvertTo-Json -Compress) + [Environment]::NewLine),
        (New-Object System.Text.UTF8Encoding $false)
      )
      Release-ActivationLock $lockPath 'caseowner'
      $remaining = Read-ActivationLock $lockPath
      $owner = if ($null -eq $remaining) { 'missing' } else { [string]$remaining.ownerId }
      Write-Output ("{0}|{1}" -f (Test-Path -LiteralPath $lockPath), $owner)
    `);

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("True|CaseOwner");
  });
});

describePwsh("install.ps1 release asset failures", () => {
  /**
   * Runs a real install.ps1 that downloads a zip, verifies two digests and
   * expands the archive. On a Windows runner that is PowerShell start-up plus
   * Expand-Archive plus disk, none of which this test is asserting anything
   * about — it asserts the archive path completes and records provenance. The
   * shared 20s integration budget was close enough to that cost to fail a green
   * release gate at 20000.70ms, so this one gets a guard sized to catch a stuck
   * installer instead of a slow one.
   */
  test("installs the verified zip member and records archive provenance", async () => {
    const target = hostWindowsTarget();
    const body = "MZ-archived-kunai";
    const archive = createReleaseArchive(target, new TextEncoder().encode(body));
    const binaryDigest = createHash("sha256").update(body).digest("hex");
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-archive-ok");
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
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });

          expect(result.status, `${result.stderr}${result.stdout}`).toBe(0);
          expect(evidence.requests).toEqual([
            "/download/v9.8.7/SHA256SUMS.archives",
            `/download/v9.8.7/${target.archiveName}`,
            "/download/v9.8.7/SHA256SUMS",
          ]);
          expect(
            readFileSync(join(sandbox.dataDir, "versions", "9.8.7", "kunai.exe"), "utf8"),
          ).toBe(body);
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
  }, 120_000);

  test.each([
    "absolute",
    "case-variant",
    "corrupt",
    "crc",
    "extra",
    "local-traversal",
    "missing",
    "prefix",
    "reparse",
    "symlink",
    "trailing",
    "traversal",
    "wrong",
  ] as const)("rejects a %s zip archive without raw fallback or residue", async (kind) => {
    const target = hostWindowsTarget();
    const body = "MZ-safe-windows-binary";
    const canonical = createReleaseArchive(target, new TextEncoder().encode(body));
    const archive = invalidZipArchive(kind, canonical);
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const binaryDigest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox(`install-ps1-archive-${kind}`);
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
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });

          expect(result.status).not.toBe(0);
          if (kind === "crc") expect(result.stderr).toMatch(/CRC/i);
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
          expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(false);
          expect(existsSync(join(sandbox.cacheDir, "staging", "9.8.7"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects a case-variant checksum asset identity", async () => {
    const target = hostWindowsTarget();
    const body = "MZ-case-sensitive-checksum-name";
    const archive = createReleaseArchive(target, new TextEncoder().encode(body));
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const binaryDigest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-checksum-case-variant");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${target.archiveName}`]: { body: archive },
          "/download/v9.8.7/SHA256SUMS.archives": {
            body: `${archiveDigest}  ${target.archiveName.toUpperCase()}\n`,
          },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${binaryDigest}  ${target.out}\n`,
          },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });

          expect(result.status).not.toBe(0);
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
          expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects zip checksum mismatch without raw fallback", async () => {
    const target = hostWindowsTarget();
    const archive = createReleaseArchive(target, new TextEncoder().encode("MZ-mismatch"));
    const sandbox = createInstallerSandbox("install-ps1-archive-mismatch");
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
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toContain(
            `Checksum mismatch for ${target.archiveName}`,
          );
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects extracted binary checksum mismatch without raw fallback or residue", async () => {
    const target = hostWindowsTarget();
    const body = "MZ-archive-member";
    const archive = createReleaseArchive(target, new TextEncoder().encode(body));
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-extracted-mismatch");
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
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });

          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toContain(
            `Checksum mismatch for extracted ${target.out}`,
          );
          expect(evidence.requests).not.toContain(`/download/v9.8.7/${target.out}`);
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
          expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(false);
          expect(existsSync(join(sandbox.cacheDir, "staging", "9.8.7"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects zip archive and decompressed size bombs and cleans staging", async () => {
    const target = hostWindowsTarget();
    const body = "MZ-binary-larger-than-four-bytes";
    const archive = createReleaseArchive(target, new TextEncoder().encode(body));
    const archiveDigest = createHash("sha256").update(archive).digest("hex");
    const binaryDigest = createHash("sha256").update(body).digest("hex");
    for (const [label, env] of [
      ["archive", { KUNAI_DOWNLOAD_ARCHIVE_MAX_BYTES: "8" }],
      ["decompressed", { KUNAI_EXTRACTED_BINARY_MAX_BYTES: "4" }],
    ] as const) {
      const sandbox = createInstallerSandbox(`install-ps1-${label}-bomb`);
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
            const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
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

  test.each([
    ["checksum", 404],
    ["checksum", 410],
    ["archive", 404],
    ["archive", 410],
  ] as const)(
    "falls back to the legacy raw zip asset only for %s HTTP %i",
    async (missing, status) => {
      const target = hostWindowsTarget();
      const body = "MZ-legacy-raw-fallback";
      const canonical = createReleaseArchive(target, new TextEncoder().encode(body));
      const archiveDigest = createHash("sha256").update(canonical).digest("hex");
      const binaryDigest = createHash("sha256").update(body).digest("hex");
      const sandbox = createInstallerSandbox(`install-ps1-fallback-${missing}-${status}`);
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
            const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
              ...sandbox.env,
              KUNAI_DL_BASE: baseUrl,
            });
            expect(result.status, `${result.stderr}${result.stdout}`).toBe(0);
            expect(evidence.requests).toContain(`/download/v9.8.7/${target.out}`);
            expect(
              readFileSync(join(sandbox.dataDir, "versions", "9.8.7", "kunai.exe"), "utf8"),
            ).toBe(body);
          },
        );
      } finally {
        sandbox.cleanup();
      }
    },
  );

  test("does not use raw fallback for archive checksum HTTP 500", async () => {
    const target = hostWindowsTarget();
    const sandbox = createInstallerSandbox("install-ps1-archive-500");
    try {
      await withReleaseFixture(
        {
          "/download/v9.8.7/SHA256SUMS.archives": { status: 500 },
          [`/download/v9.8.7/${target.out}`]: { body: "legacy" },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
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
    const target = hostWindowsTarget();
    const sandbox = createInstallerSandbox("install-ps1-archive-stall");
    try {
      await withReleaseFixture(
        {
          "/download/v9.8.7/SHA256SUMS.archives": {
            body: `${"a".repeat(64)}  ${target.archiveName}\n`,
            chunkDelayMs: 150,
            chunkSize: 1,
          },
          [`/download/v9.8.7/${target.out}`]: { body: "legacy" },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_DOWNLOAD_MAX_ATTEMPTS: "1",
            KUNAI_DOWNLOAD_STALL_MS: "50",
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
    const asset = hostWindowsAsset();
    const body = "MZ-latest-fixture-payload";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-latest-url");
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
          const env: NodeJS.ProcessEnv = {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
            KUNAI_RELEASES_API: `${baseUrl}/releases/latest`,
          };
          // The PATH-activation diagnostic this test pins belongs to the
          // account-wide layout; a profile prints its own hint instead.
          delete env.KUNAI_CONFIG_DIR;
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps"], env);

          expect(result.status).toBe(0);
          expect(result.stdout).toContain(`Downloading ${asset} (v9.8.7)`);
          expect(result.stdout).toContain("PATH activation is environment-managed");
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
    const asset = hostWindowsAsset();
    const sandbox = createInstallerSandbox("install-ps1-empty");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body: "" },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"0".repeat(64)}  ${asset}\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toContain(
            `Downloaded asset ${asset} is empty`,
          );
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("rejects a SHA256SUMS file with no matching asset entry", async () => {
    const asset = hostWindowsAsset();
    const body = "payload-bytes-for-checksum";
    const sandbox = createInstallerSandbox("install-ps1-missum");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${"a".repeat(64)}  other-asset\n`,
          },
        },
        async (baseUrl) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).not.toBe(0);
          expect(`${result.stderr}${result.stdout}`).toContain(
            `SHA256SUMS has no entry for ${asset}`,
          );
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });

  test("404 guidance mentions npm, bun, source, and pinned version", async () => {
    const asset = hostWindowsAsset();
    const sandbox = createInstallerSandbox("install-ps1-404");
    try {
      await withReleaseFixture({}, async (baseUrl) => {
        const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
          ...sandbox.env,
          KUNAI_DL_BASE: baseUrl,
        });
        expect(result.status).not.toBe(0);
        const combined = `${result.stderr}${result.stdout}`;
        // Checksum is fetched first (parity with installLatest); 404 may name SHA256SUMS or asset.
        expect(combined).toMatch(new RegExp(`${asset}|SHA256SUMS`, "i"));
        expect(combined).toMatch(/-Method npm/i);
        expect(combined).toMatch(/-Method bun/i);
        expect(combined).toMatch(/-Method source/i);
        expect(combined).toMatch(/-Version/i);
        expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(false);
      });
    } finally {
      sandbox.cleanup();
    }
  });

  test("accepts a matching checksum from the local fixture", async () => {
    const asset = hostWindowsAsset();
    const body = "MZ-fixture-payload";
    const digest = createHash("sha256").update(body).digest("hex");
    const sandbox = createInstallerSandbox("install-ps1-ok");
    try {
      await withReleaseFixture(
        {
          [`/download/v9.8.7/${asset}`]: { body },
          "/download/v9.8.7/SHA256SUMS": {
            body: `${digest}  ${asset}\n`,
          },
        },
        async (baseUrl, evidence) => {
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
            ...sandbox.env,
            KUNAI_DL_BASE: baseUrl,
          });
          expect(result.status).toBe(0);
          expect(result.stdout).toContain(`Downloading ${asset} (v9.8.7)`);
          expect(evidence.requests).toEqual([
            "/download/v9.8.7/SHA256SUMS.archives",
            "/download/v9.8.7/SHA256SUMS",
            `/download/v9.8.7/${asset}`,
          ]);
          expect(existsSync(join(sandbox.binDir, "kunai.cmd"))).toBe(true);

          const manifest = readInstallerManifest(sandbox.configDir);
          expect(manifest.schemaVersion).toBe(2);
          expect(manifest.method).toBe("binary");
          expect(manifest.activeVersion).toBe("9.8.7");
          expect(manifest.preferredChannel).toBe("stable");
          expect(manifest.launcherPath).toBe(join(sandbox.binDir, "kunai.cmd"));
          expect(manifest.versionedPath).toBe(
            join(sandbox.dataDir, "versions", "9.8.7", "kunai.exe"),
          );
          expect(manifest.downloadBaseUrl).toBe(baseUrl);
          expect(manifest.artifactSha256).toBe(digest);
          expect(manifest.artifactName).toBe(asset);
          expect(manifest.artifactSizeBytes).toBe(Buffer.byteLength(body));
          expect(Array.isArray(manifest.managedPaths)).toBe(true);
          expect(existsSync(join(sandbox.dataDir, "versions", "9.8.7", "version.json"))).toBe(true);
          const versionMetadata = await readInstallerVersionMetadata(sandbox.dataDir, "9.8.7");
          expect(versionMetadata.sourceUrl).toBe(`${baseUrl}/download/v9.8.7/${asset}`);
        },
      );
    } finally {
      sandbox.cleanup();
    }
  });
});

/**
 * Release markers: one best-effort request after a successful install,
 * `install.marker` for a fresh install and `update.marker` over an existing
 * one, so GitHub's download count tells installs from updates. Kunai receives
 * nothing.
 * The sandbox forces DO_NOT_TRACK=1, so every other test here also proves the
 * opt-out; these turn it off explicitly to see the request at all.
 */
describePwsh("install.ps1 release markers", () => {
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
    const asset = hostWindowsAsset();
    const body = "MZ-fixture-payload";
    const digest = createHash("sha256")
      .update(options.corruptChecksum ? "other" : body)
      .digest("hex");
    const routes: [string, ReleaseFixtureRoute][] = [
      [`/download/v9.8.7/${asset}`, { body }],
      ["/download/v9.8.7/SHA256SUMS", { body: `${digest}  ${asset}\n` }],
    ];
    if (marker) routes.push([MARKER, { status: marker.status, body: "marker" }]);
    const sandbox = createInstallerSandbox("install-ps1-marker");
    if (options.consent !== false) seedConsent(sandbox.configDir);
    const outcomes: { status: number; stdout: string; stderr: string; requests: string[] }[] = [];
    try {
      await withReleaseFixture(Object.fromEntries(routes), async (baseUrl, evidence) => {
        const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", "9.8.7"], {
          ...sandbox.env,
          ...env,
          KUNAI_DL_BASE: baseUrl,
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
    const asset = hostWindowsAsset();
    const body = "MZ-fixture-payload";
    const digest = createHash("sha256").update(body).digest("hex");
    const routes: [string, ReleaseFixtureRoute][] = [];
    for (const version of ["9.8.7", "9.8.8"]) {
      routes.push([`/download/v${version}/${asset}`, { body }]);
      routes.push([`/download/v${version}/SHA256SUMS`, { body: `${digest}  ${asset}\n` }]);
      routes.push([`/download/v${version}/install.marker`, { body: "marker" }]);
      routes.push([`/download/v${version}/update.marker`, { body: "marker" }]);
    }
    const sandbox = createInstallerSandbox("install-ps1-marker-upgrade");
    seedConsent(sandbox.configDir);
    const markersPerRun: string[][] = [];
    try {
      await withReleaseFixture(Object.fromEntries(routes), async (baseUrl, evidence) => {
        for (const version of ["9.8.7", "9.8.8", "9.8.8"]) {
          const before = evidence.requests.length;
          const result = await runInstallPs1Async(["-Yes", "-SkipDeps", "-Version", version], {
            ...sandbox.env,
            ...TRACKING_ALLOWED,
            KUNAI_DL_BASE: baseUrl,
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
    // Three real pwsh installs back to back; the default 5 s is one install's worth.
  }, 60_000);

  test("is not fetched when the install fails", async () => {
    const result = await installWith(TRACKING_ALLOWED, { status: 200 }, { corruptChecksum: true });
    expect(result.status).not.toBe(0);
    expect(result.requests).not.toContain(MARKER);
  });
});
