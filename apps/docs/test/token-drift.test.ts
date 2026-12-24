import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "../../..");
const TOKENS_CSS = path.join(ROOT, "apps/docs/app/styles/tokens.css");
const DESIGN_TOKENS = path.join(ROOT, "packages/design/src/tokens.ts");

// These mean the same thing in the app and on the site, so they are the same color. On white each
// needs a darker step to stay readable, and only the dark half can match the app.
const SHARED = [
  "--films",
  "--series",
  "--anime",
  "--rose",
  "--kunai-ok",
  "--kunai-warning",
] as const;

describe("docs design token drift", () => {
  const designTs = fs.readFileSync(DESIGN_TOKENS, "utf-8").toLowerCase();
  const tokensCss = fs.readFileSync(TOKENS_CSS, "utf-8");

  test.each(SHARED)("%s is a color of @kunai/design", (name) => {
    const value = tokensCss.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1];
    const dark = value?.match(/#[0-9a-f]{6}/gi)?.at(-1);
    expect(dark).toBeDefined();
    expect(designTs).toContain(dark!.toLowerCase());
  });
});
