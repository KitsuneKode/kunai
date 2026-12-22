// The restore point older versions left behind
//
// Setup used to rewrite preferences, sync and every language lane in one go,
// and saved the config it was about to replace. Setup writes no preferences
// now, so nothing makes a new one. The file someone already has still restores
// from /settings.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { getKunaiPaths } from "@/services/storage/storage-read-models";
import type { KitsuneConfig } from "@kunai/config";

/**
 * Keys owned by the analytics consent contract. A backup that can bring back
 * a revoked consent or a cleared `installId` is a consent bypass wearing an
 * undo hat, so they never come out of the file, whatever wrote it.
 */
const CONSENT_OWNED_CONFIG_KEYS = [
  "analytics",
  "analyticsNoticeShown",
  "installId",
  "analyticsCohort",
  "lastAnalyticsPingAt",
  "analyticsRetryAfter",
  "analyticsEndpoint",
] as const satisfies readonly (keyof KitsuneConfig)[];

function stripConsentOwnedKeys(config: Partial<KitsuneConfig>): Partial<KitsuneConfig> {
  const stripped = { ...config };
  for (const key of CONSENT_OWNED_CONFIG_KEYS) delete stripped[key];
  return stripped;
}

/**
 * Sibling of `config.json`, and exactly one of them.
 *
 * A growing history is a maintenance burden nobody asked for — and a directory
 * of timestamped configs is harder to reason about than one file whose name
 * says when it was taken.
 */
export function preSetupSnapshotPath(): string {
  return `${getKunaiPaths().configPath}.pre-setup.bak`;
}

export function preSetupSnapshotExists(): boolean {
  return existsSync(preSetupSnapshotPath());
}

/** Read the snapshot back, or `null` when there is none or it is unreadable. */
export async function readPreSetupSnapshot(): Promise<Partial<KitsuneConfig> | null> {
  try {
    const raw = await readFile(preSetupSnapshotPath(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return stripConsentOwnedKeys(parsed as Partial<KitsuneConfig>);
  } catch {
    return null;
  }
}
