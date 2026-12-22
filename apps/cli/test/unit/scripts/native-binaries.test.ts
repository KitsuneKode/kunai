import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { RELEASE_BINARY_TARGETS } from "@/services/update/platform-assets";

import { NATIVE_BUILD_TARGETS } from "../../../scripts/build-shared";

const REPO_ROOT = resolve(import.meta.dir, "../../../../..");

type Workflow = {
  jobs: Record<
    string,
    {
      needs?: string | string[];
      uses?: string;
      strategy?: { matrix: { include: { id: string; binary: string }[] } };
      steps?: { run?: string }[];
    }
  >;
};

async function workflow(name: string): Promise<Workflow> {
  const text = await Bun.file(join(REPO_ROOT, ".github/workflows", name)).text();
  // SAFETY: repository-owned YAML; the assertions below read only these fields.
  return Bun.YAML.parse(text) as Workflow;
}

test("the native workflow builds exactly the targets the release takes prebuilt", async () => {
  const native = await workflow("native-binaries.yml");
  const include = native.jobs.build?.strategy?.matrix.include ?? [];
  expect(include.map((entry) => entry.id).toSorted()).toEqual([...NATIVE_BUILD_TARGETS].toSorted());
  for (const { id, binary } of include) {
    expect(RELEASE_BINARY_TARGETS.find((target) => target.id === id)?.out).toBe(binary);
  }
});

test("release and the weekly build both wait for the native binaries and use them", async () => {
  for (const [file, job] of [
    ["release.yml", "candidate"],
    ["build-binaries.yml", "all-targets"],
  ] as const) {
    const { jobs } = await workflow(file);
    expect(jobs["native-binaries"]?.uses).toBe("./.github/workflows/native-binaries.yml");
    expect(jobs[job]?.needs).toBe("native-binaries");
    const build = jobs[job]?.steps?.find((step) => step.run?.includes("build:binaries"));
    expect(build?.run).toContain("--prebuilt");
    // Turbo's key has no platform in it, so a cache hit could undo all this.
    expect(build?.run).not.toContain("turbo");
  }
});

test("a missing native binary stops the build instead of shipping the slow one", async () => {
  const root = await mkdtemp(join(tmpdir(), "kunai-prebuilt-"));
  try {
    const child = Bun.spawnSync(
      [
        process.execPath,
        join(REPO_ROOT, "apps/cli/scripts/build-binaries.ts"),
        "--only",
        "windows-x64",
        "--prebuilt",
        root,
        "--output-directory",
        join(root, "out"),
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(child.exitCode).not.toBe(0);
    expect(child.stderr.toString()).toContain("windows-x64 must be built natively");
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 });
  }
});
