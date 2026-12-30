import { describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { link, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { unpackText as unpackPage } from "@/infra/build/unpack-text";
import { RELEASE_BINARY_TARGETS } from "@/services/update/platform-assets";
import releaseKey from "@/services/update/release-key.json";

import {
  sharedAnsiStylesPlugin,
  aotByDefault,
  bytecodeByDefault,
  COMPILED_BINARY_BUDGET_MIB_BY_TARGET,
  assertCompiledBinaryBudget,
  assertNoForbiddenReleaseInputs,
  assertNpmBundleBudget,
  COMPILED_BINARY_BUDGET_MIB,
  compiledBinaryBudgetMib,
  hostCompileTriple,
  NPM_BUNDLE_BUDGET_KB,
  forbiddenReleaseInputs,
  formatBuildSize,
  mapWithConcurrency,
  compileBinaryBuildOptions,
  npmBundleBuildOptions,
  releaseBuildBaseOptions,
  releaseCompileFlags,
  releaseDefine,
  requireBuildMetafile,
  resolveBuildConcurrency,
  smokeReleaseKeyDefine,
  topReleaseInputs,
  trimFor,
  trimOptionFor,
  type BunBuildMetafile,
  phonePagePlugin,
} from "../../../scripts/build-shared";

function metafile(inputs: readonly string[]): BunBuildMetafile {
  // SAFETY: deliberately minimal metafile fixture — the guard only reads
  // `inputs` keys, so `outputs` can stay empty.
  return {
    inputs: Object.fromEntries(inputs.map((input) => [input, { bytes: 1, imports: [] }])),
    outputs: {},
  } as BunBuildMetafile;
}

describe("release build shared guards", () => {
  test("allows production source graph inputs", () => {
    const graph = metafile(["src/main.ts", "../../packages/providers/src/vidlink/direct.ts"]);

    expect(forbiddenReleaseInputs(graph)).toEqual([]);
    expect(() => assertNoForbiddenReleaseInputs(graph)).not.toThrow();
  });

  test("rejects tests experiments plans prototypes and legacy imports in release graphs", () => {
    const graph = metafile([
      "src/main.ts",
      "test/unit/provider.test.ts",
      "test/harness/render-capture.ts",
      "test/vhs/setup.tape",
      "test/live/provider.smoke.ts",
      ".reference/experiments/scratchpads/probe.ts",
      ".archive/legacy/apps/cli/src/providers/old.ts",
      ".plans/runtime-note.md",
      ".prototypes/harness/server.js",
    ]);

    expect(forbiddenReleaseInputs(graph)).toEqual([
      ".archive/legacy/apps/cli/src/providers/old.ts",
      ".plans/runtime-note.md",
      ".prototypes/harness/server.js",
      ".reference/experiments/scratchpads/probe.ts",
      "test/harness/render-capture.ts",
      "test/live/provider.smoke.ts",
      "test/unit/provider.test.ts",
      "test/vhs/setup.tape",
    ]);
    expect(() => assertNoForbiddenReleaseInputs(graph)).toThrow("non-production inputs");
  });

  test("requires Bun to return a metafile when the release build requests one", () => {
    expect(() => requireBuildMetafile(undefined)).toThrow("did not return a metafile");
  });

  test("ranks metafile inputs by byte size", () => {
    const graph = metafile(["src/small.ts", "src/large.ts"]);
    graph.inputs["src/small.ts"] = { bytes: 10, imports: [] };
    graph.inputs["src/large.ts"] = { bytes: 100, imports: [] };

    expect(topReleaseInputs(graph, 1)).toEqual([{ path: "src/large.ts", bytes: 100 }]);
  });
});

test("the program carries a small phone page that stands on its own", async () => {
  const cli = join(import.meta.dirname, "../../..");
  const page = join(cli, "src/app/serve/web");
  const built = await Bun.build({
    entrypoints: [join(page, "../entry.ts")],
    files: {
      [join(page, "../entry.ts")]:
        `import page from "./web/app.js" with { type: "file" }; import style from ${JSON.stringify(join(page, "style.css"))} with { type: "text" }; export default [page, style];`,
    },
    plugins: [phonePagePlugin(cli)],
  });
  const program = (await built.outputs[0]?.text()) ?? "";
  const packed = program.match(/br:[\w+/=]+/g) ?? [];
  expect(packed).toHaveLength(1);
  const unpacked = packed.map(unpackPage);
  const file = built.outputs.find(({ kind }) => kind === "asset");
  if (!file) throw new Error("Missing phone script");
  expect(file.path).toEndWith(".gz");
  const script = new TextDecoder().decode(Bun.gunzipSync(await file.arrayBuffer()));
  expect(script).toContain("/api/progress");
  expect(script).not.toMatch(/from\s*"\.\//);
  expect(unpacked.some((value) => value.includes("#player{"))).toBe(true);
  expect(unpacked.some((value) => value.includes(".transport-center"))).toBe(true);
  expect(unpackPage("plain text")).toBe("plain text");
  const written = await Array.fromAsync(new Bun.Glob("*.js").scan({ cwd: page, absolute: true }));
  const sizes = await Promise.all(written.map((path) => Bun.file(path).text()));
  expect(program.length + file.size).toBeLessThan(sizes.join("").length * 0.7);
});

test("the program carries the stream player squeezed, and not as a script", async () => {
  const cli = join(import.meta.dir, "../../..");
  const built = await Bun.build({
    entrypoints: ["/entry.ts"],
    root: cli,
    files: {
      "/entry.ts": `import player from "hls.js/dist/hls.min.mjs" with { type: "file" }; export default player;`,
    },
    plugins: [phonePagePlugin(cli)],
    target: "bun",
  });
  const player = built.outputs.find(({ kind }) => kind === "asset");
  expect(player?.path).toEndWith(".gz");
  const script = Bun.gunzipSync(await player!.arrayBuffer());
  expect(new TextDecoder().decode(script)).toContain("recoverMediaError");
});

describe("smoke release key", () => {
  const SMOKE = "MCowBQYDK2VwAyEAUU26Z7GccwDq+0IxOiY7wv/BiIiYAQW5E48/1C4hZF0=";
  const embedded = (env: Readonly<Record<string, string | undefined>>) =>
    releaseDefine(env)["import.meta.kunaiReleasePublicKey"];

  test("a normal build embeds the reviewed pin", () => {
    expect(embedded({})).toBe(JSON.stringify(releaseKey.ed25519Spki));
    expect(embedded({ KUNAI_SMOKE_RELEASE_KEY_SPKI: "  " })).toBe(
      JSON.stringify(releaseKey.ed25519Spki),
    );
  });

  test("a smoke build embeds the throwaway key instead", () => {
    expect(embedded({ KUNAI_SMOKE_RELEASE_KEY_SPKI: SMOKE })).toBe(JSON.stringify(SMOKE));
  });

  test("the Release workflow and malformed keys are refused, never silently ignored", () => {
    expect(() => smokeReleaseKeyDefine(SMOKE, "Release")).toThrow(/Release workflow/);
    expect(() => smokeReleaseKeyDefine("not-a-key", "CI")).toThrow(/base64 Ed25519 SPKI/);
  });
});

describe("release build shared options", () => {
  const root = "/repo/apps/cli";

  test("keeps runtime env resolution disabled for published artifacts", () => {
    expect(releaseBuildBaseOptions(root).env).toBe("disable");
    expect(releaseBuildBaseOptions(root).drop).toEqual(["debugger"]);
  });

  test("bundles workspace packages for the npm artifact", () => {
    expect(npmBundleBuildOptions(root, { minify: true }).packages).toBe("bundle");
    expect(npmBundleBuildOptions(root, { minify: true }).format).toBe("esm");
    expect(npmBundleBuildOptions(root, { minify: false }).minify).toBe(false);
  });

  test("externalizes xmldom from the unpublished dev bundle but not compiled binaries", () => {
    const bundlePlugins = npmBundleBuildOptions(root, { minify: true }).plugins ?? [];
    const binaryPlugins =
      compileBinaryBuildOptions(root, {
        triple: "bun-linux-x64",
        outfile: "/tmp/kunai",
      }).plugins ?? [];
    expect(bundlePlugins.some((plugin) => plugin.name === "kunai-npm-bundle-externals")).toBe(true);
    expect(binaryPlugins.some((plugin) => plugin.name === "kunai-npm-bundle-externals")).toBe(
      false,
    );
  });

  test.each(["direct", "symlinked", "hardlinked-manifest"] as const)(
    "embeds only the CLI version through a %s root, preserving other manifests and runtime env",
    async (rootKind) => {
      const sandboxRoot = await mkdtemp(join(tmpdir(), "kunai-build-manifest-"));
      const fixtureRoot = join(sandboxRoot, "project");
      const buildRoot =
        rootKind === "symlinked" ? join(sandboxRoot, "linked-project") : fixtureRoot;
      try {
        await mkdir(fixtureRoot);
        if (rootKind === "symlinked") {
          await symlink(fixtureRoot, buildRoot, process.platform === "win32" ? "junction" : "dir");
        }
        await mkdir(join(fixtureRoot, "src"));
        await mkdir(join(fixtureRoot, "other"));
        await Bun.write(join(fixtureRoot, "tsconfig.json"), "{}");
        await Bun.write(
          join(fixtureRoot, "package.json"),
          JSON.stringify({ version: "1.2.3-test", scripts: { test: "UNUSED_CLI_SCRIPT_MARKER" } }),
        );
        if (rootKind === "hardlinked-manifest") {
          await mkdir(join(fixtureRoot, "manifest-alias"));
          await link(
            join(fixtureRoot, "package.json"),
            join(fixtureRoot, "manifest-alias/package.json"),
          );
        }
        await Bun.write(
          join(fixtureRoot, "other/package.json"),
          JSON.stringify({ scripts: { test: "other manifest stays intact" } }),
        );
        await Bun.write(
          join(fixtureRoot, "src/main.ts"),
          [
            rootKind === "hardlinked-manifest"
              ? 'import cli from "../manifest-alias/package.json" with { type: "json" };'
              : 'import cli from "../package.json" with { type: "json" };',
            'import other from "../other/package.json" with { type: "json" };',
            "console.log(JSON.stringify([cli.version, other.scripts.test, process.env.KUNAI_MANIFEST_RUNTIME_TEST]));",
          ].join("\n"),
        );

        const result = await Bun.build(npmBundleBuildOptions(buildRoot, { minify: true }));
        expect(result.success).toBe(true);
        const bundle = join(fixtureRoot, "dist/kunai.js");
        const declared = statSync(join(buildRoot, "package.json"), { bigint: true });
        const imported = statSync(
          join(
            fixtureRoot,
            rootKind === "hardlinked-manifest" ? "manifest-alias/package.json" : "package.json",
          ),
          { bigint: true },
        );
        const diagnostics = JSON.stringify({
          buildRoot,
          fileIds: [`${declared.dev}:${declared.ino}`, `${imported.dev}:${imported.ino}`],
          inputs: Object.keys(requireBuildMetafile(result.metafile).inputs),
        });
        expect(await Bun.file(bundle).text(), diagnostics).not.toContain(
          "UNUSED_CLI_SCRIPT_MARKER",
        );
        const child = Bun.spawn([process.execPath, bundle], {
          env: { ...process.env, KUNAI_MANIFEST_RUNTIME_TEST: "resolved at runtime" },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [code, stdout, stderr] = await Promise.all([
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);
        expect(code).toBe(0);
        expect(stderr).toBe("");
        expect(JSON.parse(stdout)).toEqual([
          "1.2.3-test",
          "other manifest stays intact",
          "resolved at runtime",
        ]);
      } finally {
        await rm(sandboxRoot, { recursive: true, force: true });
      }
    },
  );

  test("disables bunfig autoload for compiled binaries", () => {
    // SAFETY: `compile` narrows to the flags this test asserts; the widened
    // BunBuildOptions type does not surface them.
    const compile = compileBinaryBuildOptions(root, {
      triple: "bun-linux-x64",
      outfile: "/tmp/kunai",
    }).compile as { autoloadBunfig?: boolean; autoloadDotenv?: boolean };
    expect(compile.autoloadBunfig).toBe(false);
    expect(compile.autoloadDotenv).toBe(false);
  });

  test("formats build sizes for logs", () => {
    expect(formatBuildSize(512)).toBe("512 B");
    expect(formatBuildSize(2048)).toBe("2.0 KiB");
    expect(formatBuildSize(5 * 1024 * 1024)).toBe("5.0 MiB");
  });

  test("resolves binary build concurrency from argv and env", () => {
    expect(resolveBuildConcurrency(["--jobs", "4"])).toBe(4);
    expect(resolveBuildConcurrency([], { KUNAI_BUILD_JOBS: "3" })).toBe(3);
    expect(resolveBuildConcurrency([])).toBe(2);
  });

  test("runs mapWithConcurrency in bounded parallelism", async () => {
    let active = 0;
    let peak = 0;
    const out = await mapWithConcurrency([1, 2, 3, 4], 2, async (value) => {
      active += 1;
      peak = Math.max(peak, active);
      await nextTurn();
      active -= 1;
      return value * 2;
    });
    expect(out).toEqual([2, 4, 6, 8]);
    expect(peak).toBeLessThanOrEqual(2);
  });

  test("enforces npm bundle budget", () => {
    // Pinned on purpose: raising the ratchet has to be a deliberate edit with a
    // documented measurement in build-shared.ts, not a number that drifts up
    // whenever a bundle grows.
    // Last raised 3806 → 3807 for phone and terminal usability fixes, measured with
    // Bun 1.5.0 (see build-shared.ts).
    expect(NPM_BUNDLE_BUDGET_KB).toBe(3_807);
    expect(() => assertNpmBundleBudget(3_898_368)).not.toThrow();
    expect(() => assertNpmBundleBudget(3_898_369)).toThrow("budget 3807 KiB");
  });

  test("enforces per-target compiled binary size budget and supports bytecode opt-in", () => {
    const linuxBudgetMib = compiledBinaryBudgetMib("linux-x64");
    const darwinBudgetMib = compiledBinaryBudgetMib("darwin-arm64");
    expect(darwinBudgetMib).not.toBe(linuxBudgetMib);
    expect(compiledBinaryBudgetMib("unknown-target")).toBe(COMPILED_BINARY_BUDGET_MIB);

    const linuxBudgetBytes = linuxBudgetMib * 1024 * 1024;
    expect(() => assertCompiledBinaryBudget("linux-x64", linuxBudgetBytes)).not.toThrow();
    expect(() => assertCompiledBinaryBudget("linux-x64", linuxBudgetBytes + 1)).toThrow(
      `budget ${linuxBudgetMib} MiB`,
    );
    // Compiled on another machine it never ships, so only the general ceiling holds.
    expect(() =>
      assertCompiledBinaryBudget("linux-x64", linuxBudgetBytes + 1, { standIn: true }),
    ).not.toThrow();
    const darwinBudgetBytes = darwinBudgetMib * 1024 * 1024;
    expect(() => assertCompiledBinaryBudget("darwin-arm64", darwinBudgetBytes + 1)).toThrow(
      `budget ${darwinBudgetMib} MiB`,
    );
    const withBytecode = compileBinaryBuildOptions(
      root,
      { triple: "bun-linux-x64", outfile: "/tmp/kunai" },
      { aot: false, bytecode: true },
    );
    expect(withBytecode.bytecode).toBe(true);
    expect(withBytecode.format).toBe("esm");
    expect(withBytecode.bytecodeDepth).toBe(2);
    expect(releaseCompileFlags(withBytecode).aot).toBeUndefined();
    expect(releaseCompileFlags(withBytecode).trim).toEqual({ locales: ["en"] });
    expect(releaseCompileFlags(withBytecode).functionSource).toBeUndefined();

    const withAot = compileBinaryBuildOptions(
      root,
      { triple: "bun-linux-x64", outfile: "/tmp/kunai" },
      { aot: true },
    );
    expect(withAot.bytecode).toBeUndefined();
    expect(releaseCompileFlags(withAot).aot).toBe(true);
    expect(releaseCompileFlags(withAot).trim).toEqual(trimOptionFor("bun-linux-x64", true));
    expect(releaseCompileFlags(withAot).functionSource).toBe(false);

    const withoutTrim = compileBinaryBuildOptions(
      root,
      { triple: "bun-linux-x64", outfile: "/tmp/kunai" },
      { aot: true, trim: false },
    );
    expect(releaseCompileFlags(withoutTrim).trim).toBeUndefined();
  });
});

describe("AOT, trim, bytecode and size budgets per release target", () => {
  test("hostCompileTriple maps native hosts and skips unsupported platforms", () => {
    expect(hostCompileTriple({ platform: "linux", arch: "x64", musl: false })).toBe(
      "bun-linux-x64",
    );
    expect(hostCompileTriple({ platform: "linux", arch: "x64", musl: true })).toBe(
      "bun-linux-x64-musl",
    );
    expect(hostCompileTriple({ platform: "linux", arch: "arm64", musl: false })).toBe(
      "bun-linux-arm64",
    );
    expect(hostCompileTriple({ platform: "linux", arch: "arm64", musl: true })).toBe(
      "bun-linux-arm64-musl",
    );
    expect(hostCompileTriple({ platform: "darwin", arch: "arm64" })).toBe("bun-darwin-arm64");
    expect(hostCompileTriple({ platform: "darwin", arch: "x64" })).toBe("bun-darwin-x64");
    expect(hostCompileTriple({ platform: "win32", arch: "x64" })).toBe("bun-windows-x64");
    expect(hostCompileTriple({ platform: "win32", arch: "arm64" })).toBe("bun-windows-arm64");
    expect(hostCompileTriple({ platform: "freebsd", arch: "x64" })).toBeUndefined();
  });

  test("aotByDefault enables AOT only when target matches the host runner", () => {
    expect(aotByDefault("bun-linux-x64", "bun-linux-x64")).toBe(true);
    expect(aotByDefault("bun-linux-x64-musl", "bun-linux-x64")).toBe(false);
    expect(aotByDefault("bun-darwin-arm64", "bun-linux-x64")).toBe(false);
    expect(aotByDefault("bun-linux-arm64-android", "bun-linux-x64")).toBe(false);
    expect(aotByDefault("bun-linux-x64", null)).toBe(false);
  });

  test("KUNAI_COMPILE_AOT=0 disables AOT for host builds", () => {
    const prev = process.env.KUNAI_COMPILE_AOT;
    const hostTriple = hostCompileTriple();
    expect(hostTriple).toBeDefined();
    try {
      process.env.KUNAI_COMPILE_AOT = "0";
      const opts = compileBinaryBuildOptions("/repo/apps/cli", {
        triple: hostTriple!,
        outfile: "/tmp/kunai",
      });
      expect(releaseCompileFlags(opts).aot).toBeUndefined();
      expect(releaseCompileFlags(opts).trim).toEqual(trimOptionFor(hostTriple!, false));
    } finally {
      if (prev === undefined) delete process.env.KUNAI_COMPILE_AOT;
      else process.env.KUNAI_COMPILE_AOT = prev;
    }
  });

  test("only Linux builds drop the other languages' formatting data", () => {
    const keepsEnglishOnly = (triple: string) => trimOptionFor(triple, false) !== true;
    expect(keepsEnglishOnly("bun-linux-x64-baseline")).toBe(true);
    expect(keepsEnglishOnly("bun-linux-arm64-musl")).toBe(true);
    expect(keepsEnglishOnly("bun-linux-arm64-android")).toBe(false);
    expect(keepsEnglishOnly("bun-darwin-arm64")).toBe(false);
    expect(keepsEnglishOnly("bun-windows-x64")).toBe(false);
  });

  test("trimFor defaults to true and respects explicit and env overrides", () => {
    expect(trimFor(undefined, {})).toBe(true);
    expect(trimFor(undefined, { KUNAI_COMPILE_TRIM: "0" })).toBe(false);
    expect(trimFor(undefined, { KUNAI_COMPILE_TRIM: "1" })).toBe(true);
    expect(trimFor(false, { KUNAI_COMPILE_TRIM: "1" })).toBe(false);
    expect(trimFor(true, { KUNAI_COMPILE_TRIM: "0" })).toBe(true);
  });

  test("bytecode is on for Linux and macOS, off for Windows and Android", () => {
    const onByDefault = RELEASE_BINARY_TARGETS.filter((target) => bytecodeByDefault(target.triple))
      .map((target) => target.id)
      .sort();
    expect(onByDefault).toEqual([
      "darwin-arm64",
      "darwin-x64",
      "linux-arm64",
      "linux-arm64-musl",
      "linux-x64",
      "linux-x64-musl",
    ]);
  });

  test("every target has a budget, and every budget fits the ceiling shipped updaters enforce", () => {
    for (const target of RELEASE_BINARY_TARGETS) {
      const budget = COMPILED_BINARY_BUDGET_MIB_BY_TARGET.get(target.id);
      expect(budget).toBeDefined();
      expect((budget ?? Infinity) * 1024 * 1024).toBeLessThanOrEqual(target.maxBinaryBytes);
    }
  });
});

function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

test("deduplicates ansi-styles across chalk, wrap-ansi, and slice-ansi with identical output", async () => {
  const CLI_ROOT = join(import.meta.dir, "../../..");
  const sandbox = await mkdtemp(join(tmpdir(), "kunai-ansi-dedupe-"));
  try {
    await mkdir(join(sandbox, "src"));
    const entry = join(sandbox, "src/entry.ts");
    const inkEntry = Bun.resolveSync("ink", join(CLI_ROOT, "package.json"));
    const chalkEntry = Bun.resolveSync("chalk", inkEntry);
    const wrapAnsiEntry = Bun.resolveSync("wrap-ansi", inkEntry);
    const sliceAnsiEntry = Bun.resolveSync("slice-ansi", inkEntry);
    await Bun.write(
      entry,
      [
        `import chalk from ${JSON.stringify(chalkEntry)};`,
        `import wrapAnsi from ${JSON.stringify(wrapAnsiEntry)};`,
        `import sliceAnsi from ${JSON.stringify(sliceAnsiEntry)};`,
        "chalk.level = 3; const colored = chalk.bgGray.bold.hex('#ff8888')('韓国語 hello world');",
        "console.log(JSON.stringify({",
        "  wrapped: wrapAnsi(colored, 6),",
        "  sliced: sliceAnsi(colored, 0, 5),",
        "}));",
      ].join("\n"),
    );

    const buildAndRun = async (dedupe: boolean) => {
      const built = await Bun.build({
        entrypoints: [entry],
        target: "bun",
        format: "esm",
        minify: true,
        metafile: true,
        plugins: dedupe ? [sharedAnsiStylesPlugin(CLI_ROOT)] : [],
      });
      expect(built.success).toBe(true);
      const graph = requireBuildMetafile(built.metafile);
      const ansiInputs = Object.keys(graph.inputs).filter((input) => input.includes("ansi-styles"));
      const outFile = join(sandbox, dedupe ? "deduped.js" : "raw.js");
      const firstOutput = built.outputs[0];
      if (!firstOutput) throw new Error("Expected Bun.build to emit an output artifact");
      await Bun.write(outFile, firstOutput);
      const proc = Bun.spawn([process.execPath, outFile], { stdout: "pipe", stderr: "pipe" });
      const [code, stdout, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      expect(code).toBe(0);
      expect(stderr).toBe("");
      return { ansiInputs, stdout };
    };

    const raw = await buildAndRun(false);
    const deduped = await buildAndRun(true);
    expect(raw.ansiInputs.length).toBeGreaterThan(1);
    expect(deduped.ansiInputs).toHaveLength(raw.ansiInputs.length - 1);
    expect(raw.stdout).toContain("\\u001b");
    expect(deduped.stdout).toBe(raw.stdout);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("Ink's optional debugger cannot connect from a release", async () => {
  const root = join(import.meta.dir, "../../..");
  const ink = Bun.resolveSync("ink", join(root, "package.json"));
  const built = await Bun.build({
    ...releaseBuildBaseOptions(root),
    entrypoints: [ink],
  });
  expect(built.success).toBe(true);
  const inputs = Object.keys(requireBuildMetafile(built.metafile).inputs);
  expect(inputs.some((path) => path.includes("react-devtools-core-stub"))).toBe(true);
  expect(
    inputs.filter(
      (path) =>
        path.endsWith("is-devtools-reachable.js") || path.endsWith("devtools-window-polyfill.js"),
    ),
  ).toEqual([]);
});
