import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { loadProductionProviderModules } from "@/container/bootstrap-providers";
import { DEFAULT_CONFIG } from "@kunai/config";

import { PRODUCTION_PROVIDER_MATRIX } from "../../live/provider-matrix-entries";

const REPO_ROOT = resolve(import.meta.dir, "../../../../..");
const RETIRED_PROVIDER_IDS = new Set(["videasy", "vidking", "anidb"]);

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".next") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(?:ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

function runtimeSourceFiles(): string[] {
  const roots = [
    join(REPO_ROOT, "apps/cli/src"),
    join(REPO_ROOT, "apps/mobile/src"),
    join(REPO_ROOT, "apps/relay-server/src"),
    join(REPO_ROOT, "packages/core/src"),
    join(REPO_ROOT, "packages/config/src"),
    join(REPO_ROOT, "packages/providers/src"),
    join(REPO_ROOT, "packages/relay/src"),
    join(REPO_ROOT, "packages/storage/src"),
    join(REPO_ROOT, "packages/types/src"),
  ];
  return roots.flatMap((root) => collectSourceFiles(root));
}

describe("executable architecture invariants (AGENTS.md enforced as code)", () => {
  test("every runtime TTLCache instantiation declares an explicit maxEntries ceiling", () => {
    const violations: string[] = [];
    for (const file of runtimeSourceFiles()) {
      const content = readFileSync(file, "utf8");
      const matches = [...content.matchAll(/new TTLCache\b[\s\S]{0,240}?\);/g)];
      for (const match of matches) {
        if (!/\bmaxEntries\s*:/.test(match[0])) {
          violations.push(`${relative(REPO_ROOT, file)}: ${match[0].replace(/\s+/g, " ")}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("production provider roster and live matrix are a 1:1 bijection with zero retired providers", async () => {
    const rosterIds = (await loadProductionProviderModules(DEFAULT_CONFIG))
      .map((module) => module.providerId)
      .sort();
    const matrixIds = PRODUCTION_PROVIDER_MATRIX.map((entry) => entry.provider).sort();

    expect(matrixIds).toEqual(rosterIds);

    for (const id of [...rosterIds, ...matrixIds]) {
      expect(RETIRED_PROVIDER_IDS.has(id)).toBe(false);
    }

    const defaultIds = [
      DEFAULT_CONFIG.provider,
      DEFAULT_CONFIG.animeProvider,
      DEFAULT_CONFIG.youtubeProvider,
      ...DEFAULT_CONFIG.providerPriority,
      ...DEFAULT_CONFIG.animeProviderPriority,
      ...DEFAULT_CONFIG.youtubeProviderPriority,
    ];
    for (const id of defaultIds) {
      expect(RETIRED_PROVIDER_IDS.has(id)).toBe(false);
    }
  });

  test("runtime code never hardcodes ~/.config/kunai outside getKunaiPaths()", () => {
    const violations: string[] = [];
    const allowedRelPaths = new Set([
      "packages/storage/src/paths.ts",
      "apps/cli/src/infra/storage/kunai-paths.ts",
    ]);
    for (const file of runtimeSourceFiles()) {
      const rel = relative(REPO_ROOT, file).replace(/\\/g, "/");
      if (allowedRelPaths.has(rel)) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (line.trim().startsWith("//") || line.trim().startsWith("*")) return;
        if (/~\/\.config\/kunai|['"`]\.config\/kunai/.test(line)) {
          violations.push(`${rel}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  test("providers reuse @kunai/core combineAbortSignals instead of hand-rolling anySignal", () => {
    const violations: string[] = [];
    for (const file of collectSourceFiles(join(REPO_ROOT, "packages/providers/src"))) {
      const content = readFileSync(file, "utf8");
      if (/\bfunction\s+anySignal\s*\(/.test(content)) {
        violations.push(relative(REPO_ROOT, file));
      }
    }
    expect(violations).toEqual([]);
  });
});
