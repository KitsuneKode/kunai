import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "../../..");
const TOKENS_CSS = path.join(ROOT, "apps/docs/app/styles/tokens.css");
const DESIGN_TOKENS = path.join(ROOT, "packages/design/src/tokens.ts");

// The accent and the status colours mean the same thing in the app and on the site.
// Backgrounds and text do not: a terminal sits on neutral black, the site on night blue.
const EXPECTED_HEX = {
  "--color-fd-primary": "#ff8fb0",
  "--kunai-ok": "#54d6a0",
  "--kunai-warning": "#f59a3c",
  "--kunai-danger": "#ff5d5d",
} as const;

function readCssVar(css: string, name: string): string | null {
  const match = css.match(
    new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\s*([^;]+);`),
  );
  return match?.[1]?.trim() ?? null;
}

describe("docs design token drift", () => {
  test("tokens.css shares the accent and status colours with @kunai/design", () => {
    const tokensCss = fs.readFileSync(TOKENS_CSS, "utf-8");
    const designTs = fs.readFileSync(DESIGN_TOKENS, "utf-8");

    for (const [cssVar, hex] of Object.entries(EXPECTED_HEX)) {
      expect(readCssVar(tokensCss, cssVar)).toBe(hex);
      expect(designTs.toLowerCase()).toContain(hex.toLowerCase());
    }
  });
});
