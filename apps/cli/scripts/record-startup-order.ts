#!/usr/bin/env bun
/**
 * Record which code a launch runs, so ahead-of-time builds place it together
 * (`compile.aotOrder`). A cold start then reads about a quarter fewer pages from
 * disk. Bun can only record on Linux; the profile applies to every target and
 * survives code changes, so re-record it only after startup itself changes.
 *
 *   bun run build:startup-order
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compileBinaryBuildOptions, hostCompileTriple, STARTUP_ORDER_FILE } from "./build-shared";

const ROOT = join(import.meta.dirname, "..");
const SETTLE_MS = 4_000;

/** A throwaway profile, so recording never opens the developer's own. */
function launchEnv(home: string, profile: string): Record<string, string | undefined> {
  return {
    PATH: process.env.PATH,
    HOME: home,
    KUNAI_CONFIG_DIR: join(home, "profile"),
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    LANG: "en_US.UTF-8",
    DO_NOT_TRACK: "1",
    BUN_AOT_ORDER_OUT: profile,
  };
}

const triple = hostCompileTriple();
if (process.platform !== "linux" || !triple) {
  console.error("[startup-order] Bun records a startup only on Linux.");
  process.exit(1);
}

const work = await mkdtemp(join(tmpdir(), "kunai-startup-order-"));
try {
  const outfile = join(work, "kunai");
  const build = await Bun.build(
    compileBinaryBuildOptions(ROOT, { triple, outfile }, { aot: true, recordStartup: true }),
  );
  if (!build.success) throw new AggregateError(build.logs, "[startup-order] build failed");

  // The first launch opens on a fresh profile; the second is the everyday start.
  const profile = join(work, "order");
  for (let launch = 0; launch < 2; launch += 1) {
    const child = Bun.spawn([outfile], {
      cwd: work,
      env: launchEnv(work, profile),
      terminal: { cols: 120, rows: 40 },
    });
    await Bun.sleep(SETTLE_MS);
    child.kill("SIGTERM");
    await child.exited;
  }
  const recorded = await Bun.file(profile).text();
  if (!recorded.startsWith("aot-order ")) throw new Error("[startup-order] nothing was recorded");
  await Bun.write(join(ROOT, STARTUP_ORDER_FILE), recorded);
  console.log(`[startup-order] wrote ${STARTUP_ORDER_FILE} (${recorded.split("\n").length} lines)`);
} finally {
  await rm(work, { recursive: true, force: true });
}
