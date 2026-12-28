import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../../../../..");
const manifest = await Bun.file(join(root, "package.json")).json();
const oxlint = join(root, "node_modules/oxlint/bin/oxlint");
const packageLintIds: string[] = [];
let workspacePackageCount = 0;
for (const workspace of manifest.workspaces.packages) {
  for await (const path of new Bun.Glob(`${workspace}/package.json`).scan(root)) {
    workspacePackageCount += 1;
    const workspaceManifest = await Bun.file(join(root, path)).json();
    if (workspaceManifest.scripts?.lint) packageLintIds.push(`${workspaceManifest.name}#lint`);
  }
}

/**
 * `bun run scripts/ci-affected-run.ts <task> [selectors...]` wraps a turbo run:
 * when `--affected` selects zero tasks the wrapper falls back to a full run.
 * Either way the effective invocation is `turbo run <task> <selectors>`, so
 * this extracts the `<task>` segment matching `wanted` from a script (which may
 * be an `&&` chain) and returns it in plain turbo form.
 */
function unwrapAffectedRun(command: string, wanted: string): string | undefined {
  for (const segment of command.split("&&")) {
    const args = segment.trim().split(/\s+/);
    const wrapperIndex = args.indexOf("scripts/ci-affected-run.ts");
    if (wrapperIndex === -1) continue;
    const gateIndex = args.indexOf("--gate", wrapperIndex + 1);
    if (gateIndex !== -1) {
      const firstFlag = args.findIndex((arg, index) => index > gateIndex && arg.startsWith("--"));
      const endTasks = firstFlag === -1 ? args.length : firstFlag;
      const tasks = args.slice(gateIndex + 1, endTasks);
      if (!tasks.includes(wanted)) continue;
      return ["turbo", "run", ...tasks, ...args.slice(endTasks)].join(" ").replaceAll('"', "");
    }
    const task = args[wrapperIndex + 1];
    if (task !== wanted) continue;
    return ["turbo", "run", task, ...args.slice(wrapperIndex + 2)].join(" ").replaceAll('"', "");
  }
  return undefined;
}

/**
 * Static extraction of the task selectors a script's turbo invocation targets.
 * The lint-graph invariants are repository-owned configuration — turbo's own
 * graph resolution is turbo's tested behavior, not ours. This used to spawn
 * `turbo --dry=json` per entry point: turbo-inside-turbo inside the parallel
 * test graph, the single most load-sensitive test in the suite (#906).
 */
function turboTaskArgs(command: string): string[] {
  // Preflight steps run before the graph; find its actual Turbo segment.
  // Plain script steps carry no turbo invocation.
  const source =
    unwrapAffectedRun(command, "lint") ??
    command.split("&&").find((segment) => /^(?:bunx\s+)?turbo\s/.test(segment.trim()));
  const args = (source ?? "").trim().split(/\s+/);
  if (args[0] === "bunx") args.shift();
  expect(args.shift()).toBe("turbo");
  expect(args.shift()).toBe("run");
  return args;
}

interface TurboConfig {
  tasks: Record<string, { cache?: boolean; dependsOn?: string[] }>;
}

async function readTurboConfig(): Promise<TurboConfig> {
  // SAFETY: repository-owned configuration; the task entries asserted below
  // either exist or the assertions fail, which is the test working as intended.
  return Bun.JSON5.parse(await Bun.file(join(root, "turbo.json")).text()) as TurboConfig;
}

describe("root tooling lint", () => {
  test("local lint and CI graphs include a nonrecursive uncached tooling task", async () => {
    const config = await readTurboConfig();
    // The task itself: root-scoped (nonrecursive by the `//#` form) and uncached.
    expect(config.tasks["//#lint:root"]?.cache).toBe(false);
    expect(manifest.scripts["lint:root"]).toBe("oxlint scripts tools");
    // `turbo run check` covers package lint through the dependency chain.
    expect(config.tasks.check?.dependsOn).toContain("lint");
    for (const name of ["lint", "ci", "ci:affected", "check"]) {
      const tasks = turboTaskArgs(manifest.scripts[name]);
      expect(tasks).toContain("//#lint:root");
      // `check` reaches lint through dependsOn; the other lanes select it.
      if (name !== "check") expect(tasks).toContain("lint");
    }
    // Every workspace package declares a lint script. Turbo then resolves
    // `<pkg>#lint` for the full set by its own workspace semantics — what the
    // dry-run comparison used to verify indirectly at turbo-in-turbo cost.
    expect(packageLintIds).toHaveLength(workspacePackageCount);
  });

  test("both hosted lint lanes select tooling, including an empty affected range", async () => {
    // SAFETY: the workflow is this repo's own ci.yml; the filter below no-ops if
    // the lint lanes were renamed, which the length assertion then catches.
    const workflow = Bun.YAML.parse(
      await Bun.file(join(root, ".github/workflows/ci.yml")).text(),
    ) as {
      jobs: { static: { steps: { name?: string; run?: string }[] } };
    };
    const lanes = workflow.jobs.static.steps.filter((step) => step.name?.startsWith("Lint ("));
    expect(lanes).toHaveLength(2);
    for (const lane of lanes) {
      const tasks = turboTaskArgs(lane.run!);
      expect(tasks).toContain("//#lint:root");
    }
  });

  for (const dirtyRoot of [null, "scripts", "tools"]) {
    test(`tooling scope ${dirtyRoot ? `rejects debugger in ${dirtyRoot}` : "accepts clean tooling without scanning unrelated content"}`, async () => {
      const fixture = mkdtempSync(join(tmpdir(), "kunai-root-lint-"));
      try {
        for (const directory of [
          "scripts",
          "tools",
          "apps/other",
          "packages/other",
          ".worktrees/other",
        ]) {
          mkdirSync(join(fixture, directory), { recursive: true });
          const source =
            directory === "scripts" || directory === "tools"
              ? directory === dirtyRoot
                ? "debugger;\n"
                : "export const value = 1;\n"
              : "debugger;\n";
          writeFileSync(join(fixture, directory, "sample.ts"), source);
        }
        writeFileSync(join(fixture, "unrelated.ts"), "debugger;\n");
        expect(manifest.scripts["lint:root"]).toBeDefined();
        const [binary, ...args] = manifest.scripts["lint:root"].split(/\s+/);
        expect(binary).toBe("oxlint");
        const child = Bun.spawn(
          [process.execPath, oxlint, ...args, "--config", join(root, ".oxlintrc.json")],
          {
            cwd: fixture,
            stdout: "pipe",
            stderr: "pipe",
          },
        );
        const [output, error, exit] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        expect(exit).toBe(dirtyRoot ? 1 : 0);
        if (dirtyRoot) expect(output + error).toContain("no-debugger");
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
    });
  }
});
