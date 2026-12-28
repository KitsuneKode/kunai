import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { storageRootEnv } from "../../helpers/storage-env";

type SetupStep = {
  name: string;
  if?: string;
  run?: string;
  uses?: string;
  "continue-on-error"?: boolean;
  with?: { path?: string; key?: string; "restore-keys"?: string };
};
const root = resolve(import.meta.dir, "../../../../..");

async function setupSteps(): Promise<SetupStep[]> {
  // SAFETY: repository-owned composite action; only its step contract is consumed.
  const action = Bun.YAML.parse(
    await Bun.file(join(root, ".github/actions/setup-bun-monorepo/action.yml")).text(),
  ) as { runs: { steps: SetupStep[] } };
  return action.runs.steps;
}

test("Windows CI opts out of restored global dependency links before installation", async () => {
  const steps = await setupSteps();
  const isolationIndex = steps.findIndex((step) => step.name === "Use project-local Windows store");
  expect(isolationIndex).toBeGreaterThanOrEqual(0);
  const isolation = steps[isolationIndex]!;
  expect(isolation.if).toBe("runner.os == 'Windows'");
  expect(isolationIndex).toBeLessThan(
    steps.findIndex((step) => step.name === "Install dependencies"),
  );
  expect(isolation.run).toBeDefined();
  const directory = await mkdtemp(join(tmpdir(), "kunai-bun-store-env-"));
  try {
    const environmentFile = join(directory, "github-env");
    const child = Bun.spawn(["bash", "-e", "-o", "pipefail", "-c", isolation.run!], {
      cwd: directory,
      env: {
        ...process.env,
        ...storageRootEnv(directory),
        GITHUB_ENV: environmentFile,
        RUNNER_TEMP: "D:/temp",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stderr = await new Response(child.stderr).text();
    expect(await child.exited, stderr).toBe(0);
    expect(await Bun.file(environmentFile).text()).toBe(
      "BUN_INSTALL_GLOBAL_STORE=0\nBUN_INSTALL_CACHE_DIR=D:/temp/bun-cache\n",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
