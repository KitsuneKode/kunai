import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { withoutGitEnv } from "../../helpers/git-env";

const ROOT = resolve(import.meta.dir, "../../../../..");
const PUBLISHER = join(ROOT, ".github/scripts/publish-provider-status.sh");
const WORKFLOW = readFileSync(join(ROOT, ".github/workflows/provider-status-sweep.yml"), "utf8");
const roots: string[] = [];

test("provider sweep makes yt-dlp available on PATH before probing", () => {
  const installStep = WORKFLOW.split("      - name: Install yt-dlp\n")[1];
  expect(installStep).toBeDefined();
  const [install, probe] = installStep?.split("      - name: Run the provider sweep\n") ?? [];
  expect(install).toContain('>> "$GITHUB_PATH"');
  expect(probe).toContain("bun run scripts/provider-status-sweep.ts");
});

test("a scheduled sweep that breaks opens an issue instead of failing quietly", () => {
  const report = WORKFLOW.split("      - name: Report a broken sweep\n")[1];
  expect(report).toContain("if: failure() && github.event_name == 'schedule'");
  expect(report).toContain("gh issue create");
  expect(WORKFLOW).toContain("issues: write");
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function status(generatedAt: string, providers = [{ id: "fixture", effectiveStatus: "healthy" }]) {
  return JSON.stringify({ schemaVersion: 1, generatedAt, providers });
}

// Stands in for GitHub: one directory is the release, its files are the assets.
const FAKE_GH = `#!/usr/bin/env bash
set -euo pipefail
echo "$1 $2" >>"$FAKE_RELEASE.log"
case "$2" in
  view) [ -d "$FAKE_RELEASE" ] ;;
  create) mkdir "$FAKE_RELEASE" ;;
  download)
    while [ "$1" != --dir ]; do shift; done
    cp "$FAKE_RELEASE/provider-status.json" "$2/" ;;
  upload) cp "$4" "$FAKE_RELEASE/" ;;
esac
`;

function publish(observed: string, published?: string) {
  const root = mkdtempSync(join(tmpdir(), "kunai-status-publication-"));
  roots.push(root);
  const repo = join(root, "repo");
  const release = join(root, "release");
  const bin = join(root, "bin");
  mkdirSync(join(repo, "apps/docs/lib"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(repo, "apps/docs/lib/generated-provider-status.json"), observed);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);
  if (published !== undefined) {
    mkdirSync(release);
    writeFileSync(join(release, "provider-status.json"), published);
  }
  const env = {
    ...withoutGitEnv(),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GITHUB_REPOSITORY: "owner/repo",
    FAKE_RELEASE: release,
    PATH: `${bin}:${process.env.PATH}`,
  };
  Bun.spawnSync(["git", "init", "-q"], { cwd: repo, env });
  const { exitCode } = Bun.spawnSync(["bash", PUBLISHER], { cwd: repo, env });
  const asset = join(release, "provider-status.json");
  return {
    exitCode,
    asset: existsSync(asset) ? readFileSync(asset, "utf8") : undefined,
    calls: existsSync(`${release}.log`) ? readFileSync(`${release}.log`, "utf8") : "",
  };
}

const OLDER = status("2026-10-02T00:00:00.000Z");
const NEWER = status("2026-10-03T00:00:00.000Z");

describe.skipIf(process.platform === "win32")("provider-status publication", () => {
  test("creates the release the first time, then uploads", () => {
    const result = publish(NEWER);
    expect(result.exitCode).toBe(0);
    expect(result.asset).toBe(NEWER);
    expect(result.calls).toContain("release create");
  });

  test("replaces an older observation and never a newer one", () => {
    expect(publish(NEWER, OLDER).asset).toBe(NEWER);
    const stale = publish(OLDER, NEWER);
    expect(stale.exitCode).toBe(0);
    expect(stale.asset).toBe(NEWER);
  });

  test("repairs a damaged published file", () => {
    expect(publish(NEWER, "{").asset).toBe(NEWER);
  });

  test("refuses malformed or empty output before touching the release", () => {
    for (const bad of ["{", status("yesterday"), status("2026-10-03T00:00:00.000Z", [])]) {
      const result = publish(bad, OLDER);
      expect(result.exitCode).not.toBe(0);
      expect(result.asset).toBe(OLDER);
      expect(result.calls).toBe("");
    }
  });
});
