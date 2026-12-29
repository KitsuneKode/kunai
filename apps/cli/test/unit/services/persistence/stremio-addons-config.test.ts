import { describe, expect, test } from "bun:test";

import type { StoredStremioAddons } from "@/domain/provider/stremio-addons";
import { ConfigServiceImpl } from "@/services/persistence/ConfigServiceImpl";
import { DEFAULT_CONFIG, type KitsuneConfig } from "@/services/persistence/ConfigStore";
import { CREDENTIAL_KEYS, type CredentialVaultPort } from "@/services/persistence/credential-vault";

const A = "https://a.example.com/manifest.json";
const B = "https://b.example.com/manifest.json";
const C = "https://c.example.com/manifest.json";

/** `config.json` as it may be on disk: typed, except that the addon list can be hand-edited. */
interface DiskConfig extends Omit<Partial<KitsuneConfig>, "stremioAddons"> {
  stremioAddons?: StoredStremioAddons;
}

interface MemoryDisk {
  disk: DiskConfig;
}

function memoryStore(initial: DiskConfig) {
  const state: MemoryDisk = { disk: { ...DEFAULT_CONFIG, ...initial } };
  return {
    state,
    store: {
      // SAFETY: deliberately not a checked `KitsuneConfig`. A real store hands the
      // service whatever a hand edit left in the file, and that is what these
      // tests feed it.
      load: async () => ({ ...state.disk }) as Partial<KitsuneConfig>,
      save: async (value: KitsuneConfig) => {
        state.disk = { ...value };
      },
      reset: async () => {},
    },
  };
}

async function saved(config: ConfigServiceImpl): Promise<void> {
  const pending = config.save();
  await config.flushPending();
  await pending;
}

/**
 * memoryStore plus the cross-process `withLock` a file backend provides. The
 * `operations` log proves the name record's read→merge→write ran inside one
 * critical section; `saves` counts writes so no-op records can assert zero.
 */
function memoryStoreWithLock(initial: DiskConfig) {
  const base = memoryStore(initial);
  const operations: string[] = [];
  let saves = 0;
  const store = {
    load: async () => {
      operations.push("load");
      return base.store.load();
    },
    save: async (value: KitsuneConfig) => {
      operations.push("save");
      saves += 1;
      return base.store.save(value);
    },
    reset: base.store.reset,
    withLock: async <T>(fn: () => Promise<T>): Promise<T> => {
      operations.push("lock");
      try {
        return await fn();
      } finally {
        operations.push("unlock");
      }
    },
  };
  return {
    state: base.state,
    store,
    operations,
    saves: () => saves,
  };
}

describe("stremioAddons in config", () => {
  test("a config saved before addons existed has none", async () => {
    const { stremioAddons: _absent, ...older } = DEFAULT_CONFIG;
    const { store } = memoryStore({});
    store.load = async () => ({ ...older });

    const config = await ConfigServiceImpl.load(store);

    expect(config.stremioAddons).toEqual([]);
  });

  test("hand-edited entries are re-read through the URL rules on load", async () => {
    const { store } = memoryStore({
      stremioAddons: [
        { url: A, name: "Alpha" },
        { url: "http://plain.example.com/manifest.json" },
        { url: "https://10.0.0.4/manifest.json" },
        "not a url",
        { url: A },
        B,
      ],
    });

    const config = await ConfigServiceImpl.load(store);

    expect(config.stremioAddons).toEqual([{ url: A, name: "Alpha" }, { url: B }]);
  });

  test("a value of the wrong shape cannot break startup", async () => {
    const { store } = memoryStore({ stremioAddons: { url: A } });

    const config = await ConfigServiceImpl.load(store);

    expect(config.stremioAddons).toEqual([]);
  });

  test("an update is normalized and reaches disk", async () => {
    const { state, store } = memoryStore({});
    const config = await ConfigServiceImpl.load(store);

    await config.update({
      stremioAddons: [{ url: ` ${A} ` }, { url: "https://localhost/manifest.json" }],
    });
    await saved(config);

    expect(config.stremioAddons).toEqual([{ url: A }]);
    expect(state.disk.stremioAddons).toEqual([{ url: A }]);
  });

  test("the getter hands out a copy, so a caller cannot edit the stored list", async () => {
    const { store } = memoryStore({ stremioAddons: [{ url: A }] });
    const config = await ConfigServiceImpl.load(store);

    // SAFETY: the cast drops `readonly` on purpose; the test is that editing the
    // returned array cannot reach the stored list.
    (config.stremioAddons as { url: string }[]).pop();

    expect(config.stremioAddons).toEqual([{ url: A }]);
  });
});

describe("recordStremioAddonName", () => {
  test("a concurrent writer's entries and other keys survive the name refresh", async () => {
    const { state, store, operations, saves } = memoryStoreWithLock({
      stremioAddons: [{ url: A, name: "Alpha" }, { url: B }],
      provider: "vidlink",
    });
    const config = await ConfigServiceImpl.load(store);
    operations.length = 0;

    // Another process rewrote the file meanwhile: B is gone, a bare-string C
    // entry arrived (a hand edit the file format tolerates), and an unrelated
    // key moved. The record must merge over that file, not boot's — and the
    // name write touches A's entry only.
    state.disk = {
      ...state.disk,
      stremioAddons: [{ url: A, name: "Alpha" }, C],
      provider: "animepahe",
    };

    await config.recordStremioAddonName(A, "Renamed Alpha");

    expect(state.disk.stremioAddons).toEqual([{ url: A, name: "Renamed Alpha" }, C]);
    expect(state.disk.provider).toBe("animepahe");
    expect(saves()).toBe(1);
    // The read→merge→write ran under one lock acquisition.
    const lockAt = operations.indexOf("lock");
    const unlockAt = operations.lastIndexOf("unlock");
    const critical = operations.slice(lockAt, unlockAt + 1);
    expect(lockAt).toBeGreaterThanOrEqual(0);
    expect(critical).toContain("load");
    expect(critical).toContain("save");
    expect(critical.indexOf("load")).toBeLessThan(critical.lastIndexOf("save"));
  });

  test("an addon another process removed is not re-added and nothing is written", async () => {
    const { state, store, saves } = memoryStoreWithLock({
      stremioAddons: [{ url: A, name: "Alpha" }, { url: B }],
    });
    const config = await ConfigServiceImpl.load(store);

    state.disk = {
      ...state.disk,
      stremioAddons: [{ url: C, name: "Gamma" }],
    };

    await config.recordStremioAddonName(A, "Renamed Alpha");

    expect(state.disk.stremioAddons).toEqual([{ url: C, name: "Gamma" }]);
    expect(saves()).toBe(0);
  });

  test("recording the name the file already has writes nothing", async () => {
    const { store, saves } = memoryStoreWithLock({
      stremioAddons: [{ url: A, name: "Alpha" }],
    });
    const config = await ConfigServiceImpl.load(store);

    await config.recordStremioAddonName(A, "Alpha");

    expect(saves()).toBe(0);
  });
});

describe("experimental opt-in in config", () => {
  test("a profile with installed addons but no opt-in loads off and keeps the list", async () => {
    const { store } = memoryStore({
      stremioAddons: [{ url: A, name: "Alpha" }, { url: B }],
    });

    const config = await ConfigServiceImpl.load(store);

    expect(config.experimentalStremioAddons).toBe(false);
    expect(config.stremioAddonsRiskAcknowledgedAt).toBe("");
    expect(config.stremioAddons).toEqual([{ url: A, name: "Alpha" }, { url: B }]);
  });

  test("hand-edited invalid types fail closed without losing unrelated fields", async () => {
    const { store } = memoryStore({ stremioAddons: [{ url: A }], provider: "vidlink" });
    // JSON.parse round-trip: the malformed consent values a hand-edited file
    // carries could never be typed literally — parsing is the point.
    store.load = async () =>
      JSON.parse(
        JSON.stringify({
          ...DEFAULT_CONFIG,
          experimentalStremioAddons: "yes",
          stremioAddonsRiskAcknowledgedAt: "recently",
          stremioAddons: [{ url: A }],
          provider: "vidlink",
        }),
      );

    const config = await ConfigServiceImpl.load(store);

    expect(config.experimentalStremioAddons).toBe(false);
    expect(config.stremioAddonsRiskAcknowledgedAt).toBe("");
    expect(config.stremioAddons).toEqual([{ url: A }]);
    expect(config.provider).toBe("vidlink");
  });

  test("update normalizes the two keys and save writes them to disk", async () => {
    const { state, store } = memoryStore({});
    const config = await ConfigServiceImpl.load(store);

    await config.update(
      // Malformed values on purpose — update() must normalize them.
      JSON.parse(
        '{"experimentalStremioAddons":"yes","stremioAddonsRiskAcknowledgedAt":"not a timestamp"}',
      ),
    );
    await saved(config);

    expect(state.disk.experimentalStremioAddons).toBe(false);
    expect(state.disk.stremioAddonsRiskAcknowledgedAt).toBe("");

    const ack = new Date().toISOString();
    await config.update({
      experimentalStremioAddons: true,
      stremioAddonsRiskAcknowledgedAt: ack,
    });
    await saved(config);
    expect(state.disk.experimentalStremioAddons).toBe(true);
    expect(state.disk.stremioAddonsRiskAcknowledgedAt).toBe(ack);
  });
});

describe("consent across two writers on one file", () => {
  test("a standalone disable through one service is visible to a running peer at the next read", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { FileStorage } = await import("@/infra/storage/FileStorage");
    const { ConfigStoreImpl } = await import("@/services/persistence/ConfigStoreImpl");
    const { stremioAddonsEnabled } = await import("@/domain/provider/stremio-addons");

    const dir = mkdtempSync(join(tmpdir(), "kunai-consent-"));
    try {
      const configPath = join(dir, "config.json");
      // The running session and the standalone CLI are two services over one file.
      const session = await ConfigServiceImpl.load(
        new ConfigStoreImpl(new FileStorage({ config: configPath })),
      );
      const standalone = await ConfigServiceImpl.load(
        new ConfigStoreImpl(new FileStorage({ config: configPath })),
      );

      await standalone.update({
        experimentalStremioAddons: true,
        stremioAddonsRiskAcknowledgedAt: "2026-01-01T00:00:00.000Z",
      });
      await standalone.save();
      await standalone.flushPending();
      expect(stremioAddonsEnabled(session.readStremioAddonsConsent?.() ?? session.getRaw())).toBe(
        true,
      );

      await standalone.update({ experimentalStremioAddons: false });
      await standalone.save();
      await standalone.flushPending();

      const seen = session.readStremioAddonsConsent?.() ?? session.getRaw();
      expect(seen.experimentalStremioAddons).toBe(false);
      // The acknowledgement the CLI wrote survives to the session's read.
      expect(seen.stremioAddonsRiskAcknowledgedAt).toBe("2026-01-01T00:00:00.000Z");
      expect(stremioAddonsEnabled(seen)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function memoryVault(
  backend: CredentialVaultPort["backend"] = "secret-service",
): CredentialVaultPort & { readonly entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    backend,
    entries,
    get: async (key) => entries.get(key),
    set: async (key, value) => {
      entries.set(key, value);
    },
    delete: async (key) => {
      entries.delete(key);
    },
  };
}

describe("stremioAddons in the OS credential vault", () => {
  const PRIVATE_A = "https://addon.example.com/realdebrid=SECRET_TOKEN_A/manifest.json";
  const PRIVATE_B = "https://addon2.example.com/token=SECRET_TOKEN_B/manifest.json";

  test("existing plaintext addon URLs migrate to the vault without loss and scrub config.json", async () => {
    const vault = memoryVault();
    const { state, store } = memoryStore({
      stremioAddons: [{ url: PRIVATE_A }, { url: B, name: "Beta" }],
      experimentalStremioAddons: true,
      stremioAddonsRiskAcknowledgedAt: "2026-01-01T00:00:00.000Z",
    });

    const config = await ConfigServiceImpl.load(store, vault);

    expect(config.stremioAddons).toEqual([{ url: PRIVATE_A }, { url: B, name: "Beta" }]);
    expect(state.disk.stremioAddons).toEqual([]);
    expect(JSON.stringify(state.disk)).not.toContain("SECRET_TOKEN_A");
    expect(vault.entries.get(CREDENTIAL_KEYS.stremioAddons)).toBe(
      JSON.stringify([{ url: PRIVATE_A }, { url: B, name: "Beta" }]),
    );

    const relaunched = await ConfigServiceImpl.load(store, vault);
    expect(relaunched.stremioAddons).toEqual([{ url: PRIVATE_A }, { url: B, name: "Beta" }]);
    expect(state.disk.stremioAddons).toEqual([]);
  });

  test("removing one addon drops its address from the vault; removing the last deletes the entry", async () => {
    const vault = memoryVault();
    const { state, store } = memoryStore({});
    const config = await ConfigServiceImpl.load(store, vault);

    await config.update({ stremioAddons: [{ url: PRIVATE_A }, { url: PRIVATE_B }] });
    await saved(config);
    expect(state.disk.stremioAddons).toEqual([]);
    expect(vault.entries.get(CREDENTIAL_KEYS.stremioAddons)).toContain("SECRET_TOKEN_A");
    expect(vault.entries.get(CREDENTIAL_KEYS.stremioAddons)).toContain("SECRET_TOKEN_B");

    await config.update({ stremioAddons: [{ url: PRIVATE_B }] });
    await saved(config);
    expect(state.disk.stremioAddons).toEqual([]);
    expect(vault.entries.get(CREDENTIAL_KEYS.stremioAddons)).not.toContain("SECRET_TOKEN_A");
    expect(vault.entries.get(CREDENTIAL_KEYS.stremioAddons)).toContain("SECRET_TOKEN_B");

    await config.update({ stremioAddons: [] });
    await saved(config);
    expect(vault.entries.has(CREDENTIAL_KEYS.stremioAddons)).toBe(false);
    expect(state.disk.stremioAddons).toEqual([]);
  });

  test("file fallback backend and absent vault keep addon URLs in config.json", async () => {
    for (const vault of [memoryVault("file"), undefined]) {
      const { state, store } = memoryStore({});
      const config = await ConfigServiceImpl.load(store, vault);
      await config.update({ stremioAddons: [{ url: PRIVATE_A }] });
      await saved(config);
      expect(state.disk.stremioAddons).toEqual([{ url: PRIVATE_A }]);
      if (vault) expect(vault.entries.size).toBe(0);
    }
  });

  test("unverified vault write retains plaintext on disk instead of losing addons", async () => {
    const vault: CredentialVaultPort = {
      backend: "secret-service",
      get: async () => "mismatched",
      set: async () => {},
      delete: async () => {},
    };
    const { state, store } = memoryStore({ stremioAddons: [{ url: PRIVATE_A }] });
    const config = await ConfigServiceImpl.load(store, vault);
    expect(config.stremioAddons).toEqual([{ url: PRIVATE_A }]);
    expect(state.disk.stremioAddons).toEqual([{ url: PRIVATE_A }]);
  });

  test("recordStremioAddonName updates vaulted entries without re-adding removed addons", async () => {
    const vault = memoryVault();
    vault.entries.set(CREDENTIAL_KEYS.stremioAddons, JSON.stringify([{ url: A }, { url: B }]));
    const { state, store } = memoryStoreWithLock({ stremioAddons: [] });
    const config = await ConfigServiceImpl.load(store, vault);

    await config.recordStremioAddonName(A, "Alpha Addon");
    expect(state.disk.stremioAddons).toEqual([]);
    expect(vault.entries.get(CREDENTIAL_KEYS.stremioAddons)).toBe(
      JSON.stringify([{ url: A, name: "Alpha Addon" }, { url: B }]),
    );
    expect(config.stremioAddons).toEqual([{ url: A, name: "Alpha Addon" }, { url: B }]);

    // Sibling removed B from the vault; refreshing B's name must not resurrect it.
    vault.entries.set(
      CREDENTIAL_KEYS.stremioAddons,
      JSON.stringify([{ url: A, name: "Alpha Addon" }]),
    );
    await config.recordStremioAddonName(B, "Beta Addon");
    expect(vault.entries.get(CREDENTIAL_KEYS.stremioAddons)).toBe(
      JSON.stringify([{ url: A, name: "Alpha Addon" }]),
    );
  });

  test("reset clears vaulted addon URLs", async () => {
    const vault = memoryVault();
    const { state, store } = memoryStore({ stremioAddons: [{ url: PRIVATE_A }] });
    const config = await ConfigServiceImpl.load(store, vault);
    expect(vault.entries.has(CREDENTIAL_KEYS.stremioAddons)).toBe(true);

    await config.reset();
    expect(vault.entries.has(CREDENTIAL_KEYS.stremioAddons)).toBe(false);
    expect(state.disk.stremioAddons).toEqual([]);
  });
});
