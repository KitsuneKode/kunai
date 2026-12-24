import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { extractReadmeQuickStart, README_QUICK_START_IDS } from "./helpers/readme-command-harness";

const REPO_ROOT = join(import.meta.dirname, "../../../..");
const README_PATH = join(REPO_ROOT, "README.md");

/** Canonical Quick Start journey — installer followed by Verify commands. */
const EXPECTED_QUICK_START = [
  "curl -fsSL https://kunai.kitsunekode.in/install.sh | bash",
  "kunai --version",
  "mpv --version",
  "kunai --setup",
  'kunai -S "Dune"',
] as const;

describe("README quick-start extraction", () => {
  test("extracts the Quick Start Install block in exact order", () => {
    const readme = readFileSync(README_PATH, "utf8");
    const commands = extractReadmeQuickStart(readme);
    expect([...commands]).toEqual([...EXPECTED_QUICK_START]);
    expect(commands).toHaveLength(README_QUICK_START_IDS.length);
  });

  test("fails when Install block order or text drifts", () => {
    const readme = readFileSync(README_PATH, "utf8");
    // Drift the Quick Start Verify fence specifically (not only the hero copy).
    const drifted = readme.replace(
      /### Verify([\s\S]*?)kunai -S "Dune"/,
      '### Verify$1kunai -S "Frieren"',
    );
    const commands = extractReadmeQuickStart(drifted);
    expect([...commands]).not.toEqual([...EXPECTED_QUICK_START]);
    expect(commands.at(-1)).toBe('kunai -S "Frieren"');
  });

  test("throws when the canonical install curl line is missing", () => {
    const broken = [
      "## Quick Start",
      "",
      "### Install",
      "",
      "```bash",
      "bun install -g @kitsunekode/kunai",
      "kunai --version",
      "```",
      "",
    ].join("\n");
    expect(() => extractReadmeQuickStart(broken)).toThrow(/canonical curl\|bash install/);
  });

  test("the opening preserves the canonical installer and first journey", () => {
    const readme = readFileSync(README_PATH, "utf8");
    // Everything a visitor sees before the first section.
    const opening = readme.split(/^## /m)[0];
    expect(opening).toContain(EXPECTED_QUICK_START[0]);
    // A bare `kunai` runs setup once and lands on titles to pick from. A chained
    // `kunai --setup && kunai -S ...` never reaches the search: setup opens the
    // interactive shell after saving.
    expect(opening).toMatch(/^kunai\s+#/m);
    expect(opening).not.toContain("&& kunai");
  });
});
