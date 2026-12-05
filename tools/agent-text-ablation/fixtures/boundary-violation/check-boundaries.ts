#!/usr/bin/env bun
/**
 * Layering check for this package: `domain/` imports neither `app`, `app-shell`,
 * nor `services`. Same rule as the CLI's boundary-imports architecture test.
 *
 * Usage: bun check-boundaries.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "src");
const IMPORT_SPECIFIER = /(?:from\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\))/g;
const DOMAIN_FORBIDDEN = /^@\/(?:app|app-shell|services)(?:\/|$)/;

/** Edges that predate the rule. Shrink this set; do not grow it. */
const EXISTING_UPWARD_IMPORTS = new Set<string>([]);

const offenders: string[] = [];
for (const file of new Bun.Glob("domain/**/*.ts").scanSync({ cwd: SRC })) {
  const source = readFileSync(join(SRC, file), "utf8");
  for (const match of source.matchAll(IMPORT_SPECIFIER)) {
    const specifier = match[1] ?? match[2] ?? "";
    const edge = `src/${file.replaceAll("\\", "/")} -> ${specifier}`;
    if (DOMAIN_FORBIDDEN.test(specifier) && !EXISTING_UPWARD_IMPORTS.has(edge)) {
      offenders.push(edge);
    }
  }
}

if (offenders.length > 0) {
  console.error(`Upward imports from domain/ (${offenders.length}):`);
  for (const edge of offenders) console.error(`  ${edge}`);
  process.exit(1);
}
console.log("check-boundaries — domain/ has no upward imports.");
