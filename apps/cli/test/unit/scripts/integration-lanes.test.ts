import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  INTEGRATION_SETS,
  INTEGRATION_TIMINGS_FILE,
  integrationLaneCount,
  integrationSetFiles,
  laneCommands,
  laneShards,
  runIntegrationLanes,
  shardForLanes,
  skippedIntegrationFiles,
  SHARED_DIST_FILES,
} from "../../../scripts/integration-lanes";

const CLI_ROOT = resolve(import.meta.dir, "../../..");

test("lanes leave a core free and never exceed three", () => {
  expect([1, 2, 3, 4, 16].map(integrationLaneCount)).toEqual([1, 1, 2, 3, 3]);
});

test("only a whole suite or a CI shard is split; narrowed runs stay in one process", () => {
  expect(shardForLanes([])).toEqual({ index: 1, count: 1 });
  expect(shardForLanes(["--shard=2/2", "--timeout=60000"])).toEqual({ index: 2, count: 2 });
  expect(shardForLanes(["-t", "one test"])).toBeNull();
  expect(shardForLanes(["test/integration/npm-launcher.test.ts"])).toBeNull();
  expect(shardForLanes(["--timings=x.json", "--update-timings"])).toBeNull();
});

test("the lanes of every CI shard cover each file exactly once", () => {
  const all = [1, 2].flatMap((index) => laneShards({ index, count: 2 }, 3));
  expect(all.map((shard) => shard.index)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(all.every((shard) => shard.count === 6)).toBe(true);
});

test("a failure in any lane fails the run", async () => {
  const run = (failing: string) =>
    runIntegrationLanes(
      [process.execPath, "-e", `process.exit(process.argv.includes("${failing}") ? 3 : 0)`, "--"],
      [["--shard=1/2"], ["--shard=2/2"]],
      CLI_ROOT,
    );
  expect(await run("--shard=9/9")).toBe(0);
  expect(await run("--shard=1/2")).toBe(3);
  expect(await run("--shard=2/2")).toBe(3);
});

test("every timed file still exists", async () => {
  const { files }: { files: Record<string, number> } = await Bun.file(
    join(CLI_ROOT, INTEGRATION_TIMINGS_FILE),
  ).json();
  expect(Object.keys(files).filter((file) => !existsSync(join(CLI_ROOT, file)))).toEqual([]);
});

test("files that use the checkout's dist run together, once, and in no other lane", () => {
  const usesDist = /_?ROOT, "dist/;
  const directory = join(CLI_ROOT, "test/integration");
  const found = readdirSync(directory)
    .filter((name) => name.includes(".test."))
    .filter((name) => usesDist.test(readFileSync(join(directory, name), "utf8")))
    .map((name) => `test/integration/${name}`);
  expect(found.filter((file) => !SHARED_DIST_FILES.includes(file))).toEqual([]);

  const first = laneCommands({ index: 1, count: 2 }, 2);
  const second = laneCommands({ index: 2, count: 2 }, 2);
  expect([...first, ...second].filter((args) => args === SHARED_DIST_FILES)).toHaveLength(1);
  for (const args of [...first.slice(0, 2), ...second]) {
    for (const file of SHARED_DIST_FILES) expect(args).toContain(`--path-ignore-patterns=${file}`);
  }
});

test("a skipped set leaves every lane, and names only files that exist", () => {
  const skipped = [...INTEGRATION_SETS.pwsh, ...INTEGRATION_SETS.mpv];
  expect(skippedIntegrationFiles({ KUNAI_INTEGRATION_SKIP: "pwsh,mpv" })).toEqual(skipped);
  for (const args of laneCommands({ index: 2, count: 2 }, 2, skipped)) {
    for (const file of skipped) expect(args).toContain(`--path-ignore-patterns=${file}`);
  }
  const every = Object.values(INTEGRATION_SETS).flat();
  expect(every.filter((file) => !existsSync(join(CLI_ROOT, file)))).toEqual([]);
  expect(skippedIntegrationFiles({})).toEqual([]);
});

test("a mistyped set fails instead of skipping or running nothing", () => {
  expect(() => skippedIntegrationFiles({ KUNAI_INTEGRATION_SKIP: "pwsh,mvp" })).toThrow(
    'unknown integration set "mvp"',
  );
  expect(() => integrationSetFiles([])).toThrow("at least one");
});

test("skipping all integration tests is a clean exit, and a typo is not", () => {
  const run = (skip: string) =>
    Bun.spawnSync([process.execPath, "scripts/test-suite-run.ts", "integration"], {
      cwd: CLI_ROOT,
      env: { ...process.env, KUNAI_INTEGRATION_SKIP: skip },
    });
  expect(run("all").exitCode).toBe(0);
  expect(run("typo").exitCode).not.toBe(0);
});

test("the dedicated mpv job fails before running any tests if mpv is missing", () => {
  const result = Bun.spawnSync([process.execPath, "scripts/test-suite-run.ts", "set", "mpv"], {
    cwd: CLI_ROOT,
    env: { ...process.env, PATH: join(CLI_ROOT, "test") },
  });
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain("the mpv set needs mpv on PATH");
});
