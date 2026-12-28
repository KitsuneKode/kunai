import { expect, test } from "bun:test";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../../../../..");
const ids = [
  "changes",
  "static",
  "test",
  "cli-integration",
  "analytics-postgres",
  "agent-real-mpv",
  "windows-cli",
  "installer-pwsh",
  "windows-binary",
  "macos-cli",
  "macos-mpv",
  "macos-binary",
  "installer-lint",
  "installer-scripts",
  "build-cli",
  "checks-docs",
  "build-binaries",
  "installer-docker",
  "installer-scenarios",
  "release-scripts",
];

function fixture() {
  return Object.fromEntries(
    ids.map((id) => [
      id,
      {
        result: ["changes", "static", "test"].includes(id) ? "success" : "skipped",
        outputs:
          id === "changes"
            ? {
                cli: "false",
                installer: "false",
                docs: "false",
                analytics: "false",
                "release-scripts": "false",
              }
            : {},
      },
    ]),
  );
}

function check(needs: ReturnType<typeof fixture>, event = "pull_request") {
  return Bun.spawnSync([process.execPath, "scripts/ci-ready.mjs"], {
    cwd: root,
    env: { ...process.env, CI_NEEDS: JSON.stringify(needs), GITHUB_EVENT_NAME: event },
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("accepts an unrelated PR with only expected conditional skips", () => {
  expect(check(fixture()).exitCode).toBe(0);
});

for (const result of ["failure", "cancelled", "skipped", "unknown"]) {
  test(`rejects required test result ${result}`, () => {
    const needs = fixture();
    needs.test!.result = result;
    expect(check(needs).exitCode).toBe(1);
  });
}

test("a PR that touches release scripts must run the release script smoke", () => {
  const needs = fixture();
  needs.changes!.outputs["release-scripts"] = "true";
  const skipped = check(needs);
  expect(skipped.exitCode).toBe(1);
  expect(skipped.stderr.toString()).toContain("release-scripts");
  needs["release-scripts"]!.result = "success";
  expect(check(needs).exitCode).toBe(0);
});

test("pushes to main skip the PR-only release script smoke", () => {
  const needs = fixture();
  for (const id of ids) if (needs[id]!.result === "skipped") needs[id]!.result = "success";
  needs["release-scripts"]!.result = "skipped";
  expect(check(needs, "push").exitCode).toBe(0);
});

test("rejects an unexpected skip after CLI changes", () => {
  const needs = fixture();
  needs.changes!.outputs.cli = "true";
  const result = check(needs);
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain("windows-cli");
});

test.each(["installer-pwsh", "installer-scripts"])(
  "CLI changes require the dedicated %s job even when the installer filter is false",
  (id) => {
    const needs = fixture();
    needs.changes!.outputs.cli = "true";
    for (const job of ids) needs[job]!.result = "success";
    needs[id]!.result = "skipped";
    const result = check(needs);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain(id);
  },
);

test("installer changes require lint, while CLI-only changes still require both test jobs", () => {
  const needs = fixture();
  for (const id of ids) needs[id]!.result = "success";
  needs.changes!.outputs.cli = "true";
  needs["installer-lint"]!.result = "skipped";
  expect(check(needs).exitCode).toBe(0);
  needs.changes!.outputs.installer = "true";
  const skipped = check(needs);
  expect(skipped.exitCode).toBe(1);
  expect(skipped.stderr.toString()).toContain("installer-lint");
  needs["installer-lint"]!.result = "failure";
  expect(check(needs).exitCode).toBe(1);
});

test("does not forgive failures in an optional job", () => {
  const needs = fixture();
  needs["installer-docker"]!.result = "failure";
  expect(check(needs).exitCode).toBe(1);
});

test("fails closed on missing filter output or dependency", () => {
  const needs = fixture();
  delete needs.changes!.outputs.cli;
  expect(check(needs).exitCode).toBe(1);
  delete needs.test;
  expect(check(needs).exitCode).toBe(1);
});

test("main honors path filters for docs-only pushes and requires agent-real-mpv on CLI pushes", () => {
  expect(check(fixture(), "push").exitCode).toBe(0);
  const cliPush = fixture();
  cliPush.changes!.outputs.cli = "true";
  expect(check(cliPush, "push").exitCode).toBe(1);
  for (const id of [
    "cli-integration",
    "agent-real-mpv",
    "installer-pwsh",
    "installer-scripts",
    "windows-cli",
    "windows-binary",
    "macos-cli",
    "macos-mpv",
    "macos-binary",
    "build-cli",
    "build-binaries",
  ])
    cliPush[id]!.result = "success";
  expect(check(cliPush, "push").exitCode).toBe(0);
});

test("Linux installer regressions run independently of PowerShell lint", async () => {
  // SAFETY: parse only the repository workflow. The assertions verify the job and step layout.
  const { jobs } = Bun.YAML.parse(
    await Bun.file(resolve(root, ".github/workflows/ci.yml")).text(),
  ) as { jobs: Record<string, { needs: string | string[]; steps: { run?: string }[] }> };
  const commands = (id: string) => jobs[id]?.steps.map((step) => step.run).join("\n");
  expect(commands("installer-scripts")).toContain("test:integration:set installer");
  expect(commands("installer-scripts")).not.toContain("PSScriptAnalyzer");
  expect(jobs["installer-scripts"]?.needs).toBe("changes");
  expect(commands("installer-lint")).toContain("Invoke-ScriptAnalyzer");
  expect(jobs["installer-lint"]?.needs).toBe("changes");
});

test("aggregate waits for every job and evaluates failures without running after workflow cancellation", async () => {
  // SAFETY: parses the repo's own committed ci.yml; a shape change fails the
  // expectations below rather than corrupting state.
  const workflow = Bun.YAML.parse(
    await Bun.file(resolve(root, ".github/workflows/ci.yml")).text(),
  ) as { jobs: Record<string, { needs?: string[]; if?: string }> };
  expect(workflow.jobs["ci-ready"]?.needs?.toSorted()).toEqual(
    Object.keys(workflow.jobs)
      .filter((id) => id !== "ci-ready")
      .sort(),
  );
  // The dedicated test jobs must run alongside CLI integration.
  expect(workflow.jobs["installer-lint"]?.if).toBe("needs.changes.outputs.installer == 'true'");
  const integration = workflow.jobs["cli-integration"]?.if;
  expect(integration).toBe(
    "needs.changes.outputs.cli == 'true' || needs.changes.outputs.installer == 'true'",
  );
  for (const id of ["installer-scripts", "installer-pwsh"])
    expect(workflow.jobs[id]?.if).toBe(integration);
  expect(workflow.jobs["ci-ready"]?.if).toBe("${{ !cancelled() }}");
});

test("Test only hands off CLI integration when the replacement jobs run", async () => {
  // SAFETY: inspect the committed workflow's job conditions and environment only.
  const { jobs } = Bun.YAML.parse(
    await Bun.file(resolve(root, ".github/workflows/ci.yml")).text(),
  ) as { jobs: Record<string, { needs?: string; if?: string; env?: Record<string, string> }> };
  expect(jobs.test?.needs).toBe("changes");
  expect(jobs.test?.env?.KUNAI_INTEGRATION_SKIP).toBe(
    "${{ (" + jobs["cli-integration"]?.if + ") && 'all' || '' }}",
  );
});

test("macOS publishes Homebrew status only after writing the complete result", async () => {
  // SAFETY: inspect the committed workflow. Do not execute workflow commands.
  const { jobs } = Bun.YAML.parse(
    await Bun.file(resolve(root, ".github/workflows/ci.yml")).text(),
  ) as { jobs: Record<string, { steps: { name?: string; run?: string }[] }> };
  const steps = jobs["macos-mpv"]!.steps;
  const start = steps.find((step) => step.name === "Start installing mpv")!.run;
  expect(start).toContain('> "$RUNNER_TEMP/mpv.exit.tmp"');
  expect(start).toContain('mv "$RUNNER_TEMP/mpv.exit.tmp" "$RUNNER_TEMP/mpv.exit"');
  expect(start).not.toContain('> "$RUNNER_TEMP/mpv.exit"');
  expect(steps.find((step) => step.name === "Wait for mpv")!.run).toContain(
    'cat "$RUNNER_TEMP/mpv.exit"',
  );
});

for (const [path, expected] of [
  ["apps/cli/src/main.ts", ["cli"]],
  ["apps/iphone/test/simulator/interface.cjs", ["phone"]],
  ["apps/cli/src/app/serve/web/player.js", ["cli", "phone"]],
  ["bun.lock", ["cli", "docs", "phone"]],
  ["tsconfig.base.json", ["cli"]],
  ["bunfig.toml", ["cli"]],
  ["patches/braces@3.0.3.patch", ["cli"]],
  ["test/helpers/install-test-storage.ts", ["cli"]],
  ["test/helpers/test-scratch.ts", ["cli"]],
  [".github/scripts/yt-dlp-ci-stub.sh", ["cli"]],
  ["packages/storage/src/paths.ts", ["cli"]],
  ["docs/users/quickstart.mdx", ["docs"]],
  ["packages/providers/src/roster.ts", ["cli", "docs"]],
  ["install.sh", ["installer"]],
  ["package.json", ["cli", "docs", "installer", "analytics"]],
  ["scripts/ci-ready.mjs", ["cli"]],
  [".github/scripts/open-release-metadata-pr.sh", ["cli"]],
  [".github/workflows/ci.yml", ["cli", "docs", "installer", "analytics"]],
] as const) {
  test(`changed path selects required lanes: ${path}`, async () => {
    // SAFETY: parses the repo's own committed ci.yml; a shape change fails the
    // expectations below rather than corrupting state.
    const workflow = Bun.YAML.parse(
      await Bun.file(resolve(root, ".github/workflows/ci.yml")).text(),
    ) as { jobs: { changes: { steps: Array<{ id?: string; with?: { filters?: string } }> } } };
    // SAFETY: the filters scalar is the same committed YAML, reparsed for its
    // lane map; absent lanes surface as a failed expectation.
    const filters = Bun.YAML.parse(
      workflow.jobs.changes.steps.find((step) => step.id === "filter")?.with?.filters ?? "",
    ) as Record<string, string[]>;
    for (const lane of expected)
      expect(filters[lane]?.some((glob) => new Bun.Glob(glob).match(path))).toBe(true);
  });
}

test("release guard emits a check for docs-only PRs", async () => {
  // SAFETY: parses the repo's own committed release-guard.yml; only the `on`
  // key shape is assumed, and the expectation fails if it is absent.
  const workflow = Bun.YAML.parse(
    await Bun.file(resolve(root, ".github/workflows/release-guard.yml")).text(),
  ) as { on: { pull_request: unknown } };
  expect(workflow.on.pull_request).toBeNull();
});

test("the main playback job opts into real mpv through Turbo strict mode", async () => {
  // SAFETY: read only the job steps from the checked-in workflow.
  const { jobs } = Bun.YAML.parse(
    await Bun.file(resolve(root, ".github/workflows/ci.yml")).text(),
  ) as { jobs: Record<string, { steps: { run?: string }[] }> };
  // SAFETY: the root Turbo configuration uses JSON with comments.
  const { tasks } = Bun.JSON5.parse(await Bun.file(resolve(root, "turbo.json")).text()) as {
    tasks: Record<string, { env?: string[]; passThroughEnv?: string[] }>;
  };
  const runs = jobs["agent-real-mpv"]?.steps.map((step) => step.run).join("\n");
  expect(runs).toContain("KUNAI_REAL_MPV=1 bun run test:agent");
  const task = tasks["test:agent"];
  expect([...(task?.env ?? []), ...(task?.passThroughEnv ?? [])]).toContain("KUNAI_REAL_MPV");
});
