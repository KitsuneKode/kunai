import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const VERCEL_CONFIGS = ["vercel.json", ...new Bun.Glob("apps/*/vercel.json").scanSync(ROOT)];

const PACK_PUBLISHER = join(ROOT, ".github/scripts/publish-files.sh");

/** A bare repository stands in for GitHub. */
function site() {
  const root = mkdtempSync(join(tmpdir(), "kunai-status-publication-"));
  roots.push(root);
  const repo = join(root, "repo");
  const remote = join(root, "remote.git");
  const bin = join(root, "bin");
  mkdirSync(join(repo, "apps/docs/lib"), { recursive: true });
  mkdirSync(bin);
  // Nothing in a test may ask a real mirror to drop its copy.
  writeFileSync(join(bin, "curl"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "curl"), 0o755);
  const env = {
    ...withoutGitEnv(),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GITHUB_REPOSITORY: "owner/repo",
    GH_TOKEN: "",
    PUBLISH_REMOTE: remote,
    PATH: `${bin}:${process.env.PATH}`,
  };
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", "-C", remote, ...args], { env }).stdout.toString();
  Bun.spawnSync(["git", "init", "-q", "--bare", remote], { env });
  Bun.spawnSync(["git", "init", "-q", repo], { env });
  return {
    root,
    published: (file: string) => git("show", `published:${file}`),
    files: () => git("ls-tree", "-r", "--name-only", "published").trim().split("\n"),
    commits: () => Number(git("rev-list", "--count", "published")),
    status(observed: string) {
      writeFileSync(join(repo, "apps/docs/lib/generated-provider-status.json"), observed);
      return Bun.spawnSync(["bash", PUBLISHER], { cwd: repo, env }).exitCode;
    },
    put(file: string, text: string, newestBy = "") {
      const path = join(root, file);
      writeFileSync(path, text);
      return Bun.spawnSync(["bash", PACK_PUBLISHER, "Source update", path], {
        cwd: repo,
        env: { ...env, PUBLISH_NEWEST_BY: newestBy },
      }).exitCode;
    },
    /** The remote turns the next push away once, as it does when someone else got there first. */
    refuseOnce() {
      const hook = join(remote, "hooks/pre-receive");
      mkdirSync(join(remote, "hooks"), { recursive: true });
      writeFileSync(hook, '#!/bin/sh\nrm "$0"\nexit 1\n');
      chmodSync(hook, 0o755);
    },
  };
}

const OLDER = status("2026-10-02T00:00:00.000Z");
const NEWER = status("2026-10-03T00:00:00.000Z");

describe.skipIf(process.platform === "win32")("publishing for installed apps", () => {
  test("makes the branch the first time and builds no website from it", () => {
    const to = site();
    expect(to.status(NEWER)).toBe(0);
    expect(to.published("provider-status.json")).toBe(NEWER);
    for (const config of VERCEL_CONFIGS) {
      expect(JSON.parse(to.published(config))).toEqual({ git: { deploymentEnabled: false } });
    }
  });

  test("the iPhone publisher stages the same Vercel exclusions with the signed files", () => {
    const workflow = readFileSync(join(ROOT, ".github/workflows/iphone-release.yml"), "utf8");
    const configure = workflow.indexOf('.github/scripts/stage-update-configs.sh "$target"');
    expect(configure).toBeGreaterThan(workflow.indexOf("git clone"));
    expect(configure).toBeLessThan(workflow.indexOf("git push"));
  });

  test("replaces an older observation and never a newer one", () => {
    const to = site();
    to.status(OLDER);
    expect(to.status(NEWER)).toBe(0);
    expect(to.published("provider-status.json")).toBe(NEWER);
    expect(to.status(OLDER)).toBe(0);
    expect(to.published("provider-status.json")).toBe(NEWER);
    expect(to.commits()).toBe(2);
  });

  test("tries again when a push is refused, with the branch there and without", () => {
    const to = site();
    to.refuseOnce();
    expect(to.status(OLDER)).toBe(0);
    expect(to.published("provider-status.json")).toBe(OLDER);
    to.refuseOnce();
    expect(to.status(NEWER)).toBe(0);
    expect(to.published("provider-status.json")).toBe(NEWER);
  });

  test("running an old source update again leaves the newer one", () => {
    const workflow = readFileSync(join(ROOT, ".github/workflows/source-pack.yml"), "utf8");
    const newestBy = /PUBLISH_NEWEST_BY: (\S+)/.exec(workflow)?.[1] ?? "";
    const pack = (revision: number) => JSON.stringify({ manifest: { revision } });
    const to = site();
    to.put("sources.json", pack(2), newestBy);
    expect(to.put("sources.json", pack(1), newestBy)).toBe(0);
    expect(to.published("sources.json")).toBe(pack(2));
    to.put("sources.json", pack(3), newestBy);
    expect(to.published("sources.json")).toBe(pack(3));
  });

  test("repairs a damaged published file", () => {
    const to = site();
    to.put("provider-status.json", "{");
    expect(to.status(NEWER)).toBe(0);
    expect(to.published("provider-status.json")).toBe(NEWER);
  });

  test("refuses malformed or empty output before publishing anything", () => {
    const to = site();
    to.status(OLDER);
    for (const bad of ["{", status("yesterday"), status("2026-10-03T00:00:00.000Z", [])]) {
      expect(to.status(bad)).not.toBe(0);
    }
    expect(to.published("provider-status.json")).toBe(OLDER);
    expect(to.commits()).toBe(1);
  });

  test("keeps the other files and the five newest source packs", () => {
    const to = site();
    to.status(NEWER);
    for (const n of [1, 2, 3, 4, 5, 6]) to.put(`sources-20261200000${n}.js.gz`, `pack ${n}`);
    expect(to.files().filter((file) => file.startsWith("sources-"))).toEqual(
      [2, 3, 4, 5, 6].map((n) => `sources-20261200000${n}.js.gz`),
    );
    expect(to.published("provider-status.json")).toBe(NEWER);
  });

  test("says so when the remote cannot be reached", () => {
    const to = site();
    rmSync(join(to.root, "remote.git"), { recursive: true });
    expect(to.status(NEWER)).not.toBe(0);
  });
});
