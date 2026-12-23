import { expect, test } from "bun:test";
import { createHash, sign } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { renderInstaller } from "../../../../scripts/packaging/render-installers";
import { createReleaseArchive } from "../../scripts/build-release-archives";
import { RELEASE_BINARY_TARGETS } from "../../src/services/update/platform-assets";
import {
  releaseSigningKeys,
  SIGNED_STATEMENT_SCENARIOS,
  signStatement,
  statementFor,
} from "../support/release-signing";
import {
  createInstallerSandbox,
  hostInstallShAsset,
  withCommandPath,
  withReleaseFixture,
  withSyntheticWindowsPayload,
} from "./helpers/installer-script-harness";

function installerShell(name: string) {
  return name === "install.ps1"
    ? Bun.which("pwsh")
    : process.platform !== "win32" && Bun.which("bash");
}

function perl() {
  return process.platform !== "win32" && Bun.which("perl");
}

/** An OpenSSL that can verify raw Ed25519 (`pkeyutl -rawin`, OpenSSL 3+). */
function realOpenSsl3(): string | undefined {
  const candidates = [
    Bun.which("openssl"),
    "/opt/homebrew/opt/openssl@3/bin/openssl",
    "/usr/local/opt/openssl@3/bin/openssl",
  ];
  for (const candidate of candidates) {
    if (!candidate || !existsSync(candidate)) continue;
    const help = Bun.spawnSync([candidate, "pkeyutl", "-help"]);
    if (/^\s*-rawin(\s|$)/m.test(help.stdout.toString() + "\n" + help.stderr.toString()))
      return candidate;
  }
  return undefined;
}

const SCENARIOS = [
  ...SIGNED_STATEMENT_SCENARIOS,
  "tampered manifest",
  "missing",
  "unsigned archive",
  "signed archive",
  "LibreSSL first on PATH",
  "no OpenSSL 3",
  "no OpenSSL 3, tampered manifest",
] as const;
type Scenario = (typeof SCENARIOS)[number];

const VERSION = "1.2.3";

/** The commands on PATH without any OpenSSL, as on a Mac or a Windows PC without Git. */
function pathWithoutOpenSsl(root: string): string {
  const tools = join(root, "tools");
  mkdirSync(tools);
  for (const dir of ["/usr/local/bin", "/usr/bin", "/bin"]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (name === "openssl" || name === "brew" || existsSync(join(tools, name))) continue;
      try {
        symlinkSync(join(dir, name), join(tools, name));
      } catch {
        // A dangling link in the system folder shadows nothing we run.
      }
    }
  }
  return tools;
}

for (const name of ["install.sh", "install.ps1"] as const) {
  const shell = installerShell(name);
  const openssl3 = realOpenSsl3();
  test.skipIf(!shell || !openssl3).each(SCENARIOS)(
    `${name} enforces its embedded key: %s`,
    async (scenario: Scenario) => {
      if (!shell || !openssl3) throw new Error("Missing shell or OpenSSL 3");
      // POSIX shims only: this reproduces Apple's LibreSSL /usr/bin/openssl.
      if (scenario === "LibreSSL first on PATH" && process.platform === "win32") return;
      const noOpenSsl = scenario.startsWith("no OpenSSL 3");
      if (noOpenSsl && process.platform === "win32") return;
      const sandbox = createInstallerSandbox("signed-install");
      try {
        const { privateKey, spki } = releaseSigningKeys();
        const script = join(sandbox.root, name);
        const windows = name === "install.ps1";
        const source = renderInstaller(name, spki);
        writeFileSync(script, windows ? withSyntheticWindowsPayload(source) : source);
        const asset = windows
          ? `kunai-windows-${process.arch === "arm64" ? "arm64" : "x64"}.exe`
          : hostInstallShAsset();
        const body = "#!/bin/sh\nexit 0\n";
        const sums = createHash("sha256").update(body).digest("hex") + "  " + asset + "\n";
        const statement = statementFor(scenario);
        const signedManifest = scenario.endsWith("tampered manifest") ? sums + "\n" : sums;
        const prefix = `/download/v${VERSION}/`;
        // The release path every published archive takes: a signed
        // SHA256SUMS.archives selects the archive, its member is then checked
        // against the signed SHA256SUMS, and the raw asset is never fetched.
        const target = RELEASE_BINARY_TARGETS.find((candidate) => candidate.out === asset);
        if (!target) throw new Error(`Missing release target for ${asset}`);
        const archive =
          scenario === "signed archive"
            ? createReleaseArchive(target, new TextEncoder().encode(body))
            : undefined;
        const archiveSums = archive
          ? `${createHash("sha256").update(archive).digest("hex")}  ${target.archiveName}\n`
          : sums;

        let env: NodeJS.ProcessEnv = {
          ...sandbox.env,
          KUNAI_DOWNLOAD_MAX_ATTEMPTS: "1",
        };
        if (scenario === "LibreSSL first on PATH") {
          const shims = join(sandbox.root, "shims");
          // A keg-only Homebrew OpenSSL 3 under `brew --prefix`.
          const brewPrefix = join(sandbox.root, "homebrew");
          const keg = join(brewPrefix, "opt", "openssl@3", "bin");
          mkdirSync(shims);
          mkdirSync(keg, { recursive: true });
          symlinkSync(openssl3, join(keg, "openssl"));
          writeFileSync(
            join(shims, "openssl"),
            // Apple's LibreSSL: no -rawin in its help, and rejects it by name.
            '#!/bin/sh\nif [ "$2" = -help ]; then printf "Usage: pkeyutl [options]\\n -in file   input file\\n" >&2; exit 1; fi\necho "pkeyutl: Option unknown option -rawin" >&2\nexit 1\n',
            { mode: 0o755 },
          );
          writeFileSync(
            join(shims, "brew"),
            `#!/bin/sh\n[ "$*" = "--prefix" ] && echo '${brewPrefix}' && exit 0\nexit 1\n`,
            { mode: 0o755 },
          );
          env = withCommandPath(env, shims);
        }

        if (noOpenSsl) env = { ...env, PATH: pathWithoutOpenSsl(sandbox.root) };

        await withReleaseFixture(
          {
            [prefix + asset]: { body },
            [prefix + "SHA256SUMS"]: { body: sums },
            [prefix + "SHA256SUMS.archives"]:
              scenario === "unsigned archive" || archive ? { body: archiveSums } : { status: 404 },
            [prefix + target.archiveName]: archive ? { body: archive } : { status: 404 },
            [prefix + "SHA256SUMS.archives.sig"]: archive
              ? {
                  body: signStatement(
                    privateKey,
                    "valid",
                    VERSION,
                    "SHA256SUMS.archives",
                    archiveSums,
                  ),
                }
              : { status: 404 },
            [prefix + "SHA256SUMS.sig"]:
              scenario === "missing"
                ? { status: 404 }
                : {
                    body: signStatement(
                      privateKey,
                      statement,
                      VERSION,
                      "SHA256SUMS",
                      signedManifest,
                    ),
                  },
          },
          async (base, evidence) => {
            const args = windows
              ? ["-NoProfile", "-File", script, "-Version", VERSION, "-Yes", "-SkipDeps"]
              : [script, "--version", VERSION, "--yes", "--skip-deps"];
            const child = Bun.spawn([shell, ...args], {
              stdout: "pipe",
              stderr: "pipe",
              env: { ...env, KUNAI_DL_BASE: base },
            });
            const [stdout, stderr, status] = await Promise.all([
              new Response(child.stdout).text(),
              new Response(child.stderr).text(),
              child.exited,
            ]);
            const accepted =
              scenario === "valid" ||
              scenario === "signed archive" ||
              scenario === "LibreSSL first on PATH" ||
              scenario === "no OpenSSL 3";
            if (accepted !== (status === 0)) throw new Error(stdout + stderr);
            expect(existsSync(join(sandbox.configDir, "install.json"))).toBe(accepted);
            if (archive) {
              expect(evidence.requests).toContain(prefix + "SHA256SUMS.archives.sig");
              expect(evidence.requests).toContain(prefix + target.archiveName);
              expect(evidence.requests).not.toContain(prefix + asset);
              expect(
                JSON.parse(readFileSync(join(sandbox.configDir, "install.json"), "utf8")),
              ).toMatchObject({
                archiveName: target.archiveName,
                archiveSha256: createHash("sha256").update(archive).digest("hex"),
                artifactName: asset,
              });
            }
            if (accepted) return;
            // Rejected before the binary is fetched, let alone activated.
            expect(evidence.requests).not.toContain(prefix + asset);
            // A missing verifier must not pass for a rejected signature.
            expect(stdout + stderr).not.toMatch(/needs OpenSSL 3/i);
            expect(stdout + stderr).toMatch(
              scenario === "missing" || scenario === "unsigned archive"
                ? /signature/i
                : /signature verification failed/i,
            );
          },
        );
      } finally {
        sandbox.cleanup();
      }
    },
  );
}

/** Order of the Ed25519 group. Adding it to S keeps the equation true, so only a range check rejects it. */
const GROUP_ORDER = 7237005577332262213973186563042994240857116359379907606001950938285454250989n;

function signatureCases() {
  const { privateKey, spki } = releaseSigningKeys();
  const message = Buffer.from("kunai-release-manifest v1\nversion: 1.2.3\n");
  const signature = sign(null, message, privateKey);
  const flip = (bytes: Buffer, at: number) => {
    const copy = Buffer.from(bytes);
    copy[at] = (copy[at] ?? 0) ^ 1;
    return copy;
  };
  const s = BigInt(`0x${Buffer.from(signature.subarray(32)).reverse().toString("hex")}`);
  const highS = Buffer.from((s + GROUP_ORDER).toString(16).padStart(64, "0"), "hex").reverse();
  const rfcKey = "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c";
  const rfcSignature =
    "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da" +
    "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00";
  const rfcSpki = Buffer.from(`302a300506032b6570032100${rfcKey}`, "hex").toString("base64");
  return [
    { label: "a real signature", spki, signature, message, valid: true },
    {
      label: "RFC 8032 test 2",
      spki: rfcSpki,
      signature: Buffer.from(rfcSignature, "hex"),
      message: Buffer.from("72", "hex"),
      valid: true,
    },
    { label: "changed message", spki, signature, message: flip(message, 3), valid: false },
    { label: "changed R", spki, signature: flip(signature, 0), message, valid: false },
    { label: "changed S", spki, signature: flip(signature, 32), message, valid: false },
    {
      label: "S above the group order",
      spki,
      signature: Buffer.concat([signature.subarray(0, 32), highS]),
      message,
      valid: false,
    },
    {
      label: "another key",
      spki: releaseSigningKeys().spki,
      signature,
      message,
      valid: false,
    },
    { label: "all zeros", spki, signature: Buffer.alloc(64), message, valid: false },
  ];
}

const ROOT = join(import.meta.dir, "../../../..");

test.skipIf(!perl())("install.sh checks signatures in Perl when there is no OpenSSL 3", () => {
  const sandbox = createInstallerSandbox("perl-verify");
  try {
    const script = readFileSync(join(ROOT, "install.sh"), "utf8");
    const program = /ED25519_VERIFY_PL='\n([\s\S]*?)\n'\n/.exec(script)?.[1];
    if (!program) throw new Error("install.sh has no Perl verifier");
    const signatureFile = join(sandbox.root, "signature");
    const messageFile = join(sandbox.root, "message");
    for (const { label, spki, signature, message, valid } of signatureCases()) {
      writeFileSync(signatureFile, signature);
      writeFileSync(messageFile, message);
      const run = Bun.spawnSync(["perl", "-e", program, spki, signatureFile, messageFile]);
      expect({ label, valid: run.exitCode === 0, stderr: run.stderr.toString() }).toEqual({
        label,
        valid,
        stderr: "",
      });
    }
  } finally {
    sandbox.cleanup();
  }
});

test.skipIf(!installerShell("install.ps1"))(
  "install.ps1 checks signatures in .NET when there is no OpenSSL 3",
  () => {
    const sandbox = createInstallerSandbox("dotnet-verify");
    try {
      const script = readFileSync(join(ROOT, "install.ps1"), "utf8");
      const start = script.indexOf("function Test-Ed25519Signature");
      const end = script.indexOf("\n}\n", start);
      if (start < 0 || end < 0) throw new Error("install.ps1 has no .NET verifier");
      const cases = signatureCases();
      const checks = cases.map(
        ({ spki, signature, message }) =>
          `Test-Ed25519Signature ([Convert]::FromBase64String('${spki}'))[12..43] ` +
          `([Convert]::FromBase64String('${signature.toString("base64")}')) ` +
          `([byte[]]@([Convert]::FromBase64String('${message.toString("base64")}')))`,
      );
      const file = join(sandbox.root, "verify.ps1");
      writeFileSync(
        file,
        [
          "Set-StrictMode -Version Latest",
          "$ErrorActionPreference = 'Stop'",
          script.slice(start, end + 3),
          ...checks,
        ].join("\n"),
      );
      const run = Bun.spawnSync(["pwsh", "-NoProfile", "-File", file], { env: sandbox.env });
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim().split(/\r?\n/)).toEqual(
        cases.map(({ valid }) => (valid ? "True" : "False")),
      );
    } finally {
      sandbox.cleanup();
    }
  },
);
