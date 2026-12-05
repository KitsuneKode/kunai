import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../../../../..");
const AGENTS = join(ROOT, "AGENTS.md");
/**
 * Non-negotiables in AGENTS.md should name a test or verifier, not re-state the
 * rule body. This ratchet keeps prose short and pointers honest.
 */
describe("AGENTS.md enforcement index", () => {
  test("names boundary-imports for layering", () => {
    const text = readFileSync(AGENTS, "utf8");
    expect(text).toContain("boundary-imports.test.ts");
    expect(text).not.toContain("Must not import");
  });

  test("non-negotiable bullets name their architecture tests", () => {
    const agents = readFileSync(AGENTS, "utf8");
    const requiredMentions = [
      "boundary-imports.test.ts",
      "contract-conformance.test.ts",
      "analytics-disclosure-once",
      "analytics-endpoint-pin",
      "analytics-payload-drift",
      "relay-default-pin.test.ts",
      "no-real-test-sleep.test.ts",
    ];
    for (const fragment of requiredMentions) {
      expect(agents).toContain(fragment);
    }
  });
});
