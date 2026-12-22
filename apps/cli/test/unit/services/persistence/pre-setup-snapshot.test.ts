import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  preSetupSnapshotExists,
  preSetupSnapshotPath,
  readPreSetupSnapshot,
} from "@/services/persistence/pre-setup-snapshot";
import { getKunaiPaths } from "@/services/storage/storage-read-models";

import { applyStorageRootEnv } from "../../../helpers/storage-env";

let root = "";
let restore: () => void = () => {};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kunai-pre-setup-"));
  restore = applyStorageRootEnv(root);
  mkdirSync(getKunaiPaths().configDir, { recursive: true });
});
afterEach(() => {
  restore();
  rmSync(root, { recursive: true, force: true });
});

test("a restore point from an older version cannot bring consent back", async () => {
  await Bun.write(
    preSetupSnapshotPath(),
    JSON.stringify({
      defaultMode: "anime",
      analytics: "enabled",
      installId: "11111111-2222-4333-8444-555555555555",
      analyticsCohort: "2026-08",
      analyticsNoticeShown: false,
      lastAnalyticsPingAt: 1,
      analyticsRetryAfter: 1,
      analyticsEndpoint: "https://elsewhere.test",
    }),
  );
  expect(preSetupSnapshotExists()).toBe(true);
  expect(await readPreSetupSnapshot()).toEqual({ defaultMode: "anime" });
});

test("no file, or one that is not a config, restores nothing", async () => {
  expect(await readPreSetupSnapshot()).toBeNull();
  await Bun.write(preSetupSnapshotPath(), "[1]");
  expect(await readPreSetupSnapshot()).toBeNull();
  await Bun.write(preSetupSnapshotPath(), "{");
  expect(await readPreSetupSnapshot()).toBeNull();
});
