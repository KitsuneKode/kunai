import { describe, expect, test } from "bun:test";

import { loadProductionProviderModules } from "@/container/bootstrap-providers";
import { createProviderPrioritySnapshot } from "@/services/providers/provider-priority";
import { DEFAULT_CONFIG } from "@kunai/config";

import { PRODUCTION_PROVIDER_MATRIX } from "../../live/provider-matrix-entries";

function argvFromLiveScript(script: string): string[] {
  const trimmed = script.trim();
  if (trimmed.startsWith("bun -e ")) {
    let expr = trimmed.slice("bun -e ".length).trim();
    if (
      (expr.startsWith('"') && expr.endsWith('"')) ||
      (expr.startsWith("'") && expr.endsWith("'"))
    ) {
      expr = expr.slice(1, -1);
    }
    return ["bun", "-e", expr];
  }
  return trimmed.split(/\s+/);
}

describe("provider live matrix roster", () => {
  test("includes every production provider exactly once", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const rosterIds = modules.map((module) => module.providerId).sort();
    const matrixIds = PRODUCTION_PROVIDER_MATRIX.map((entry) => entry.provider).sort();

    expect(matrixIds).toEqual(rosterIds);
  });

  test("primary smoke command matches test:live:<id> package scripts", async () => {
    const cliPackage = (await Bun.file(
      new URL("../../../package.json", import.meta.url),
    ).json()) as {
      scripts: Record<string, string>;
    };

    for (const row of PRODUCTION_PROVIDER_MATRIX) {
      const script = cliPackage.scripts[`test:live:${row.provider}`];
      expect(script, `test:live:${row.provider} must exist`).toBeString();
      expect([...row.command]).toEqual(argvFromLiveScript(script!));
    }
  });
});
