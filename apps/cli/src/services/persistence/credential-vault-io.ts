import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import type { KunaiPaths } from "@kunai/storage";
import type { JsonObject, JsonValue } from "@kunai/types";

import { dbg } from "../../logger";
import { CREDENTIAL_KEYS, type CredentialVaultPort } from "./credential-vault";
import {
  assertStorableSyncTokens,
  parseSyncTokenDocument,
  type SyncTokenFileIo,
  validSyncTokens,
} from "./SyncTokenStore";

const TRACKER_ENTRIES = [
  ["anilist", CREDENTIAL_KEYS.anilistTokens],
  ["tmdb", CREDENTIAL_KEYS.tmdbTokens],
] as const;

async function readPlaintext(file: string): Promise<JsonObject | undefined> {
  try {
    return parseSyncTokenDocument(await readFile(file, "utf8"));
  } catch {
    return undefined; // absent or unreadable
  }
}

/** Rewrites the plaintext file with what is left in it, or removes it when nothing is. */
async function keepPlaintext(file: string, remaining: JsonObject): Promise<void> {
  if (Object.keys(remaining).length === 0) {
    await rm(file, { force: true }).catch(() => {});
    return;
  }
  const { writeAtomicSecretJson } = await import("../../infra/fs/atomic-write");
  await writeAtomicSecretJson(file, remaining).catch(() => {});
}

/**
 * The keyring now holds what the person last chose for these trackers. What the
 * file kept for them while it stood in is older, and must not be moved over it.
 */
async function dropPlaintext(file: string, slots: readonly string[]): Promise<void> {
  const document = await readPlaintext(file);
  if (!document) return;
  const kept = Object.entries(document).filter(([key]) => !slots.includes(key));
  if (kept.length < Object.keys(document).length)
    await keepPlaintext(file, Object.fromEntries(kept));
}

/**
 * `SyncTokenFileIo` over the credential vault: each tracker is one vault entry
 * holding its JSON blob (`anilist.tokens` / `tmdb.tokens`). `writeTokens`
 * replaces the whole set — absent tracker keys delete the vault entry, which
 * is what `patchX(undefined)` and `clear()` map to. A tracker the plaintext
 * file still marks as disconnected reads as absent: the keyring refused to
 * delete its old login, and that login must not come back.
 */
export function vaultSyncTokenFileIo(vault: CredentialVaultPort): SyncTokenFileIo {
  return {
    async readTokens(path) {
      // A vault fault throws out of `get` — never read as "absent".
      // SyncTokenStore re-reads before every write, so propagating is what
      // stops a stalled daemon from erasing the other tracker's entry.
      const [disconnected, anilist, tmdb] = await Promise.all([
        readPlaintext(path),
        vault.get(CREDENTIAL_KEYS.anilistTokens),
        vault.get(CREDENTIAL_KEYS.tmdbTokens),
      ]);
      const document: Record<string, JsonValue> = {};
      for (const [slot, raw] of [
        ["anilist", anilist],
        ["tmdb", tmdb],
      ] as const) {
        if (typeof raw !== "string" || !raw || disconnected?.[slot] === null) continue;
        try {
          document[slot] = JSON.parse(raw);
        } catch {
          // A corrupted vault entry reads as absent — the tracker's reconnect
          // flow handles a missing token; a parse throw must not wedge boot.
        }
      }
      // A parsed entry with the wrong shape also reads as absent, on its own:
      // the other tracker's valid entry is still returned.
      return validSyncTokens(document);
    },
    async writeTokens(path, tokens) {
      assertStorableSyncTokens(tokens);
      const jobs: Promise<void>[] = [];
      for (const [slot, key] of TRACKER_ENTRIES) {
        const value = tokens[slot];
        jobs.push(value === undefined ? vault.delete(key) : vault.set(key, JSON.stringify(value)));
      }
      await Promise.all(jobs);
      await dropPlaintext(
        path,
        TRACKER_ENTRIES.map(([slot]) => slot),
      );
    },
    async patchTokens(path, patch) {
      assertStorableSyncTokens(patch);
      for (const [slot, key] of TRACKER_ENTRIES) {
        if (!Object.hasOwn(patch, slot)) continue;
        const value = patch[slot];
        if (value === undefined) await vault.delete(key);
        else await vault.set(key, JSON.stringify(value));
        await dropPlaintext(path, [slot]);
      }
    },
  };
}

/**
 * Move the plaintext `sync-tokens.json` into the vault.
 *
 * Ordering is the contract: vault.set → vault.get → compare → only then remove
 * the plaintext. A crash after set-but-before-delete leaves both copies —
 * the next run re-verifies and finishes; nothing is ever write→delete.
 * Idempotent: absent or empty file is a no-op, leftover entries re-migrate.
 * On any vault failure the plaintext is kept and migration retries next launch.
 */
export async function migrateSyncTokensToVault(options: {
  readonly paths: KunaiPaths;
  readonly vault: CredentialVaultPort;
}): Promise<void> {
  if (options.vault.backend === "file") return; // file backend gains nothing
  const file = join(options.paths.configDir, "sync-tokens.json");
  const plaintext = await readPlaintext(file);
  if (!plaintext) return; // nothing to move, or not a JSON object: left for the store's quarantine
  // Only a record that passes its shape check moves. An invalid one stays in
  // the plaintext file, so nothing unusable is ever written to the vault.
  const valid = validSyncTokens(plaintext);
  const remaining: Record<string, JsonValue> = { ...plaintext };

  let migrated = false;
  for (const [slot, key] of TRACKER_ENTRIES) {
    if (plaintext[slot] === null) {
      // Disconnected while the keyring was away; an old login there must go too.
      try {
        await options.vault.delete(key);
        delete remaining[slot];
        migrated = true;
      } catch {
        dbg("credential-vault", `vault delete failed for ${key}; disconnect kept in the file`);
      }
      continue;
    }
    const value = valid[slot];
    if (!value) continue;
    const blob = JSON.stringify(value);
    try {
      await options.vault.set(key, blob);
      if ((await options.vault.get(key)) !== blob) {
        dbg("credential-vault", `vault read-back mismatch for ${key}; plaintext kept`);
        continue;
      }
      // Only now may the plaintext go.
      delete remaining[slot];
      migrated = true;
    } catch {
      dbg("credential-vault", `vault write failed for ${key}; plaintext kept`);
    }
  }

  // A partial migration keeps only what didn't move.
  if (migrated) await keepPlaintext(file, remaining);
}
