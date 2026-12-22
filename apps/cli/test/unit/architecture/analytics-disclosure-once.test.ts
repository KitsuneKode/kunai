import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "../../../src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const sources = () => [...new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: SRC })];
const readersOf = (needle: string) =>
  sources()
    .filter((path) => read(path).includes(needle))
    .map((path) => path.replaceAll("\\", "/"))
    .sort();

/**
 * One place asks about analytics, and the service owns what the answer means.
 *
 * What the page does with each key is tested where it renders. These hold the
 * parts a test of one page cannot see: that no second page asks, and that no
 * caller writes the consent keys by hand.
 */
describe("analytics is asked about once", () => {
  test("only the end of a session asks", () => {
    expect(readersOf("<CountInstall")).toEqual([]);
    expect(readersOf("createElement(CountInstall")).toEqual(["app-shell/workflows/first-run.ts"]);
    expect(readersOf("askToCountInstall(container")).toEqual([
      "app-shell/workflows/quit-workflow.ts",
    ]);
  });

  test("the page shows describePayload(), never a payload of its own", () => {
    expect(read("app-shell/workflows/first-run.ts")).toContain(
      "payload: container.usageAnalytics.describePayload()",
    );
    expect(read("app-shell/stage/count-install.tsx")).not.toMatch(/"(installId|ts|id|cohort|day)"/);
  });

  test("the answer goes through the service, never by writing keys", () => {
    const body = read("app-shell/workflows/first-run.ts");
    expect(body).toContain("container.usageAnalytics.setConsent(answer)");
    expect(body).not.toContain("config.update");
    expect(read("app/bootstrap/apply-settings-to-runtime.ts")).toContain(
      "container.usageAnalytics.settleLocalPingLog()",
    );
  });

  test("main.ts holds no consent policy of its own", () => {
    const body = read("main.ts");
    // The CI=0 defect lived here: a hand-rolled second copy of the env gate.
    expect(body).not.toContain("DO_NOT_TRACK");
    expect(body).not.toContain("resolveTelemetryConsent");
    expect(body).toContain("onSessionStart");
  });
});
