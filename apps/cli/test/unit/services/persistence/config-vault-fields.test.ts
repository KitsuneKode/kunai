import { describe, expect, test } from "bun:test";

import {
  collectDirtyVaultFields,
  preserveUnchangedNestedDiskSecrets,
  readVaultedField,
  scrubVaultedFields,
  writeVaultedField,
  type VaultedConfigField,
} from "@/services/persistence/config-vault-fields";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";

function makeConfig(overrides: Partial<KitsuneConfig> = {}): KitsuneConfig {
  return {
    ...DEFAULT_CONFIG,
    ...overrides,
    youtubeMetadata: {
      ...DEFAULT_CONFIG.youtubeMetadata,
      ...overrides.youtubeMetadata,
    },
    providerRelay: {
      ...DEFAULT_CONFIG.providerRelay,
      ...overrides.providerRelay,
    },
  };
}

describe("config-vault-fields", () => {
  test("reads trimmed secrets for flat and nested vaulted fields", () => {
    const cfg = makeConfig({
      videasySessionToken: "  tok-1  ",
      tmdbApiKey: "  tmdb-1 ",
      wyzieApiKey: "  wyz-1 ",
      youtubeMetadata: { ...DEFAULT_CONFIG.youtubeMetadata, poToken: "  po-1 " },
      providerRelay: { ...DEFAULT_CONFIG.providerRelay, token: "  relay-1 " },
    });

    expect(readVaultedField(cfg, "videasySessionToken")).toBe("tok-1");
    expect(readVaultedField(cfg, "tmdbApiKey")).toBe("tmdb-1");
    expect(readVaultedField(cfg, "wyzieApiKey")).toBe("wyz-1");
    expect(readVaultedField(cfg, "youtubeMetadata.poToken")).toBe("po-1");
    expect(readVaultedField(cfg, "providerRelay.token")).toBe("relay-1");
    expect(readVaultedField({}, "youtubeMetadata.poToken")).toBe("");
    expect(readVaultedField({}, "providerRelay.token")).toBe("");
  });

  test("writeVaultedField omits youtubeMetadata.poToken when cleared and blanks others", () => {
    const populated = makeConfig({
      tmdbApiKey: "secret",
      providerRelay: { ...DEFAULT_CONFIG.providerRelay, token: "relay-secret" },
      youtubeMetadata: { ...DEFAULT_CONFIG.youtubeMetadata, poToken: "po-secret" },
    });

    const clearedPo = writeVaultedField(populated, "youtubeMetadata.poToken", "");
    expect("poToken" in clearedPo.youtubeMetadata).toBe(false);
    expect(populated.youtubeMetadata.poToken).toBe("po-secret");

    const clearedRelay = writeVaultedField(populated, "providerRelay.token", "");
    expect(clearedRelay.providerRelay.token).toBe("");

    const clearedTmdb = writeVaultedField(populated, "tmdbApiKey", "");
    expect(clearedTmdb.tmdbApiKey).toBe("");
  });

  test("scrubVaultedFields clears only requested fields", () => {
    const cfg = makeConfig({
      tmdbApiKey: "tmdb",
      wyzieApiKey: "wyzie",
      providerRelay: { ...DEFAULT_CONFIG.providerRelay, token: "relay" },
    });

    const scrubbed = scrubVaultedFields(
      cfg,
      new Set<VaultedConfigField>(["tmdbApiKey", "providerRelay.token"]),
    );
    expect(scrubbed.tmdbApiKey).toBe("");
    expect(scrubbed.providerRelay.token).toBe("");
    expect(scrubbed.wyzieApiKey).toBe("wyzie");
    expect(scrubVaultedFields(cfg, new Set())).toBe(cfg);
  });

  test("collectDirtyVaultFields does not dirty unchanged nested secrets on sibling edits", () => {
    const prev = makeConfig({
      youtubeMetadata: {
        ...DEFAULT_CONFIG.youtubeMetadata,
        instanceUrl: "https://a.example",
        poToken: "po-1",
      },
      providerRelay: { ...DEFAULT_CONFIG.providerRelay, enabled: false, token: "rel-1" },
    });
    const next = makeConfig({
      youtubeMetadata: {
        ...DEFAULT_CONFIG.youtubeMetadata,
        instanceUrl: "https://b.example",
        poToken: "po-1",
      },
      providerRelay: { ...DEFAULT_CONFIG.providerRelay, enabled: true, token: "rel-1" },
    });

    const dirty = collectDirtyVaultFields(prev, next, {
      youtubeMetadata: next.youtubeMetadata,
      providerRelay: next.providerRelay,
    });
    expect(dirty).toEqual([]);
  });

  test("a YouTube switch is not read as clearing the saved token", () => {
    const prev = makeConfig({});
    for (const change of [{ audioOnly: true }, { dearrow: true }]) {
      const next = makeConfig({
        youtubeMetadata: { ...DEFAULT_CONFIG.youtubeMetadata, ...change },
      });
      expect(
        collectDirtyVaultFields(prev, next, { youtubeMetadata: next.youtubeMetadata }),
      ).toEqual([]);
    }
  });

  test("collectDirtyVaultFields detects secret rotation, explicit clear, and flat updates", () => {
    const prev = makeConfig({
      youtubeMetadata: { ...DEFAULT_CONFIG.youtubeMetadata, poToken: "po-1" },
      providerRelay: { ...DEFAULT_CONFIG.providerRelay, token: "" },
    });

    const rotated = makeConfig({
      tmdbApiKey: "new-tmdb",
      youtubeMetadata: { ...DEFAULT_CONFIG.youtubeMetadata, poToken: "po-2" },
    });
    expect(
      collectDirtyVaultFields(prev, rotated, {
        tmdbApiKey: "new-tmdb",
        youtubeMetadata: rotated.youtubeMetadata,
      }),
    ).toEqual(["tmdbApiKey", "youtubeMetadata.poToken"]);

    const explicitClear = makeConfig({
      youtubeMetadata: { ...DEFAULT_CONFIG.youtubeMetadata, poToken: "" },
      providerRelay: { ...DEFAULT_CONFIG.providerRelay, token: "" },
    });
    expect(
      collectDirtyVaultFields(prev, explicitClear, {
        youtubeMetadata: explicitClear.youtubeMetadata,
        providerRelay: explicitClear.providerRelay,
      }),
    ).toEqual(["youtubeMetadata.poToken", "providerRelay.token"]);

    // Changing a non-secret sibling while leaving an already-empty token empty is NOT a clear
    const relayToggle = makeConfig({
      providerRelay: {
        ...DEFAULT_CONFIG.providerRelay,
        enabled: !prev.providerRelay.enabled,
        token: "",
      },
    });
    expect(
      collectDirtyVaultFields(prev, relayToggle, { providerRelay: relayToggle.providerRelay }),
    ).toEqual([]);
  });

  test("preserveUnchangedNestedDiskSecrets keeps newer disk secrets when only siblings are dirty", () => {
    const toWrite = makeConfig({
      youtubeMetadata: {
        ...DEFAULT_CONFIG.youtubeMetadata,
        instanceUrl: "https://new.example",
        poToken: "old-po",
      },
      providerRelay: { ...DEFAULT_CONFIG.providerRelay, enabled: true, token: "old-rel" },
    });
    const onDisk = makeConfig({
      youtubeMetadata: { ...DEFAULT_CONFIG.youtubeMetadata, poToken: "disk-po" },
      providerRelay: { ...DEFAULT_CONFIG.providerRelay, token: "disk-rel" },
    });

    const kept = preserveUnchangedNestedDiskSecrets(
      toWrite,
      onDisk,
      new Set<keyof KitsuneConfig>(["youtubeMetadata", "providerRelay"]),
      new Set<VaultedConfigField>(),
    );
    expect(kept.youtubeMetadata.poToken).toBe("disk-po");
    expect(kept.providerRelay.token).toBe("disk-rel");
    expect(kept.youtubeMetadata.instanceUrl).toBe("https://new.example");

    const overwritten = preserveUnchangedNestedDiskSecrets(
      toWrite,
      onDisk,
      new Set<keyof KitsuneConfig>(["youtubeMetadata", "providerRelay"]),
      new Set<VaultedConfigField>(["providerRelay.token"]),
    );
    expect(overwritten.youtubeMetadata.poToken).toBe("disk-po");
    expect(overwritten.providerRelay.token).toBe("old-rel");
  });
});
