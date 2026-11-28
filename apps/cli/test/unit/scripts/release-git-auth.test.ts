import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "../../../../..");

// The publish and metadata jobs check out with persist-credentials: false and
// authenticate their one push with a per-command http.extraheader. GitHub's git
// endpoint rejects `AUTHORIZATION: bearer <token>`: git then falls back to a
// username prompt and dies with "could not read Username" (exit 128). That is
// how the v0.4.0 tag push failed after every npm package was live. The header
// must be HTTP Basic with the `x-access-token` user, as actions/checkout sends.
const PUSHING_SCRIPTS = [
  ".github/scripts/create-canonical-tag.sh",
  ".github/scripts/open-release-metadata-pr.sh",
];

describe("release scripts authenticate git pushes the way GitHub accepts", () => {
  for (const script of PUSHING_SCRIPTS) {
    test(`${script} sends a Basic x-access-token header, never bearer`, () => {
      const source = readFileSync(join(REPO_ROOT, script), "utf8");

      expect(source).not.toMatch(/AUTHORIZATION:\s*bearer/i);
      expect(source).toContain("AUTHORIZATION: basic");
      expect(source).toContain("x-access-token:");
    });
  }
});
