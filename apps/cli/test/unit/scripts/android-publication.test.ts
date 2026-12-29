import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const workflow = readFileSync(
  resolve(import.meta.dir, "../../../../../.github/workflows/android-release.yml"),
  "utf8",
);

test("phones only see an APK after its release and older runs cannot replace it", () => {
  const release = workflow.indexOf("gh release create");
  const publish = workflow.indexOf(".github/scripts/publish-files.sh");
  expect(release).toBeGreaterThan(0);
  expect(publish).toBeGreaterThan(release);
  expect(workflow.slice(release, publish)).toContain("PUBLISH_NEWEST_BY: .versionCode");
  expect(workflow.slice(publish)).toContain("android.json");
});
