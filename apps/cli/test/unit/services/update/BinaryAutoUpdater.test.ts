import { describe, expect, test } from "bun:test";

import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { BinaryAutoUpdater, resolveAutoUpdateGate } from "@/services/update/BinaryAutoUpdater";
import type { InstallManifest } from "@/services/update/install-manifest";

function updater(
  raw: Record<string, unknown> = { updateChecksEnabled: false, autoApplyBinaryUpdates: false },
): BinaryAutoUpdater {
  return new BinaryAutoUpdater({
    config: {
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      getRaw: () => raw as never,
      update: async () => {},
      save: async () => {},
    },
    currentVersion: "0.0.0",
  });
}

describe("BinaryAutoUpdater.stopBackground", () => {
  test("clears the background interval and is idempotent", () => {
    const instance = updater();
    instance.startBackground();
    instance.stopBackground();
    instance.stopBackground();
    // Restarting after stop must be possible (interval handle was cleared).
    instance.startBackground();
    instance.stopBackground();
  });

  test("can arm the interval without duplicating an already-completed startup check", () => {
    let manifestReads = 0;
    const instance = new BinaryAutoUpdater({
      config: {
        getRaw: () =>
          ({
            updateChecksEnabled: true,
            autoApplyBinaryUpdates: true,
            updateSnoozedUntil: 0,
            updateCheckIntervalDays: 7,
            lastUpdateCheckAt: 0,
            lastUpdateCheckFailedAt: 0,
          }) as never,
        update: async () => {},
        save: async () => {},
      },
      currentVersion: "0.3.0",
      readInstallManifest: async () => {
        manifestReads += 1;
        return binaryManifest();
      },
    });

    instance.startBackground({ runImmediately: false });
    instance.stopBackground();
    expect(manifestReads).toBe(0);
  });
});

describe("BinaryAutoUpdater.runOnce", () => {
  const enabled = {
    updateChecksEnabled: true,
    autoApplyBinaryUpdates: true,
    updateSnoozedUntil: 0,
    updateCheckIntervalDays: 7,
    lastUpdateCheckAt: 0,
    lastUpdateCheckFailedAt: 0,
  };

  test("a failed install is retried even when the version lookup succeeded", async () => {
    let now = 1000;
    let attempts = 0;
    const raw = { ...enabled };
    const instance = new BinaryAutoUpdater({
      config: {
        // SAFETY: this is the update-related subset of the config used by this test.
        getRaw: () => raw as never,
        update: async (patch) => {
          Object.assign(raw, patch);
        },
        save: async () => {},
      },
      currentVersion: "0.3.0",
      now: () => now,
      readInstallManifest: async () => binaryManifest(),
      getPendingRestartVersion: async () => null,
      resolveLatestVersion: async () => "0.4.0",
      installLatest: async () => {
        attempts++;
        return { status: "failed", error: "network unavailable" };
      },
    });
    expect((await instance.runOnce()).status).toBe("error");
    expect((await instance.runOnce()).status).toBe("fresh");
    now += 30 * 60 * 1000;
    expect((await instance.runOnce()).status).toBe("error");
    expect(attempts).toBe(2);
  });

  test("cache persistence cannot hide an activation or replace the installer error", async () => {
    for (const status of ["installed", "superseded", "failed"] as const) {
      const reports: string[] = [];
      let saves = 0;
      const instance = new BinaryAutoUpdater({
        config: {
          getRaw: () => ({ ...DEFAULT_CONFIG, ...enabled }),
          update: async () => {},
          save: async () => {
            saves++;
            throw new Error("cache unavailable");
          },
        },
        diagnostics: {
          record: (event) => {
            reports.push(event.message);
            if (status === "superseded") throw new Error("trace unavailable");
          },
        },
        currentVersion: "0.3.0",
        readInstallManifest: async () => binaryManifest(),
        getPendingRestartVersion: async () => null,
        resolveLatestVersion: async () => "0.4.0",
        installLatest: async () => {
          if (status === "superseded") return { status, activeVersion: "0.5.0" };
          if (status === "failed") return { status, error: "download failed" };
          return { status, version: "0.4.0", versionPath: "test" };
        },
      });
      const expected = {
        installed: { status: "installed", version: "0.4.0" },
        superseded: { status: "pending-restart", version: "0.5.0" },
        failed: { status: "error", error: "download failed" },
      } as const;
      await expect(instance.runOnce()).resolves.toEqual(expected[status]);
      expect(saves).toBe(1);
      expect(reports).toEqual(["Could not save the update check schedule"]);
    }
  });

  test("downloads and activates a newer native binary through the transactional installer", async () => {
    const patches: unknown[] = [];
    let installedVersion = "";
    let marker: string | undefined;
    // Usage analytics is on (explicit consent, notice shown): the update is counted.
    const consented = { ...enabled, analytics: "enabled", analyticsNoticeShown: true };
    const instance = new BinaryAutoUpdater({
      config: {
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        getRaw: () => consented as never,
        update: async (patch) => {
          patches.push(patch);
        },
        save: async () => {},
      },
      currentVersion: "0.3.0",
      now: () => 123_000,
      readInstallManifest: async () => binaryManifest(),
      getPendingRestartVersion: async () => null,
      resolveLatestVersion: async () => "0.4.0",
      installLatest: async (options) => {
        installedVersion = options?.version ?? "";
        marker = options?.releaseMarker;
        return {
          status: "installed",
          version: options?.version ?? "",
          versionPath: "C:\\Users\\k\\AppData\\Local\\kunai\\versions\\0.4.0\\kunai.exe",
        };
      },
    });

    await expect(instance.runOnce()).resolves.toEqual({ status: "installed", version: "0.4.0" });
    expect(installedVersion).toBe("0.4.0");
    // An auto-update with analytics on is counted through update.marker.
    expect(marker).toBe("update.marker");
    expect(patches).toContainEqual(
      expect.objectContaining({ lastUpdateCheckAt: 123_000, lastKnownLatestVersion: "0.4.0" }),
    );
  });

  test("refuses auto-apply when another install method merely contains a versioned path", async () => {
    let resolvedLatest = false;
    const instance = new BinaryAutoUpdater({
      config: {
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        getRaw: () => enabled as never,
        update: async () => {},
        save: async () => {},
      },
      currentVersion: "0.3.0",
      readInstallManifest: async () => ({
        ...binaryManifest(),
        method: "npm-global",
      }),
      resolveLatestVersion: async () => {
        resolvedLatest = true;
        return "0.4.0";
      },
    });

    // Still refuses to auto-apply and still never reaches the network -- only
    // the label changed. "disabled" blamed a setting the user never touched;
    // this channel simply cannot replace its own binary, and the caller uses
    // the channel to name the right upgrade command instead.
    await expect(instance.runOnce()).resolves.toEqual({
      status: "not-applicable",
      channel: "npm-global",
    });
    expect(resolvedLatest).toBe(false);
  });

  test("reports the active version as pending restart when another update supersedes it", async () => {
    const instance = new BinaryAutoUpdater({
      config: {
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        getRaw: () => enabled as never,
        update: async () => {},
        save: async () => {},
      },
      currentVersion: "0.3.0",
      readInstallManifest: async () => binaryManifest(),
      getPendingRestartVersion: async () => null,
      resolveLatestVersion: async () => "0.4.0",
      installLatest: async (options) => {
        // Analytics is not on, so no marker: markers are opt-in like the ping.
        expect(options).toEqual({
          intent: "upgrade",
          version: "0.4.0",
          releaseMarker: undefined,
        });
        return { status: "superseded", activeVersion: "0.5.0" };
      },
    });

    await expect(instance.runOnce({ force: true })).resolves.toEqual({
      status: "pending-restart",
      version: "0.5.0",
    });
  });
});

describe("resolveAutoUpdateGate", () => {
  const enabled = {
    updateChecksEnabled: true,
    autoApplyBinaryUpdates: true,
    updateSnoozedUntil: 0,
    updateCheckIntervalDays: 7,
    lastUpdateCheckAt: 0,
    lastUpdateCheckFailedAt: 0,
  };

  test("automatic runs stop on either opt-out", () => {
    expect(
      resolveAutoUpdateGate({
        config: { ...enabled, autoApplyBinaryUpdates: false },
        now: 1,
        force: false,
      }),
    ).toEqual({ status: "disabled" });
    expect(
      resolveAutoUpdateGate({
        config: { ...enabled, updateChecksEnabled: false },
        now: 1,
        force: false,
      }),
    ).toEqual({ status: "disabled" });
  });

  test("automatic runs stop while snoozed, and while the last check is still fresh", () => {
    expect(
      resolveAutoUpdateGate({
        config: { ...enabled, updateSnoozedUntil: 5_000 },
        now: 1_000,
        force: false,
      }),
    ).toEqual({ status: "snoozed" });
    expect(
      resolveAutoUpdateGate({
        config: { ...enabled, lastUpdateCheckAt: 1_000 },
        now: 1_001,
        force: false,
      }),
    ).toEqual({ status: "fresh" });
  });

  test("an eligible automatic run proceeds", () => {
    expect(resolveAutoUpdateGate({ config: enabled, now: Date.now(), force: false })).toBeNull();
  });

  // The shell's manual "update now" calls runOnce({force:true}). Gating that on
  // autoApplyBinaryUpdates meant switching off *automatic* updates also broke
  // the *manual* one, which reported "Update did not apply (disabled)".
  test("an explicit forced run ignores every opt-out", () => {
    expect(
      resolveAutoUpdateGate({
        config: {
          updateChecksEnabled: false,
          autoApplyBinaryUpdates: false,
          updateSnoozedUntil: Number.MAX_SAFE_INTEGER,
          updateCheckIntervalDays: 7,
          lastUpdateCheckAt: Number.MAX_SAFE_INTEGER,
          lastUpdateCheckFailedAt: 0,
        },
        now: 1_000,
        force: true,
      }),
    ).toBeNull();
  });
});

function binaryManifest(): InstallManifest {
  return {
    schemaVersion: 2,
    method: "binary",
    activeVersion: "0.3.0",
    preferredChannel: "stable",
    launcherPath: "C:\\Users\\k\\AppData\\Local\\kunai\\bin\\kunai.exe",
    versionedPath: "C:\\Users\\k\\AppData\\Local\\kunai\\versions\\0.3.0\\kunai.exe",
    managedPaths: [],
    downloadBaseUrl: "https://github.com/KitsuneKode/kunai/releases/download",
    installedAt: "2026-07-27T00:00:00.000Z",
    updatedAt: "2026-07-27T00:00:00.000Z",
  };
}
