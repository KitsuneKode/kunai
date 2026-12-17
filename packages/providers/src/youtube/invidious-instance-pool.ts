import { setBoundedMapEntry } from "@kunai/core";
import { providerHttpErrorForStatus } from "@kunai/types";

import { blockedLiteralTargetReason } from "../shared/stream-reachability";
import { createTimeoutSignal } from "../shared/timeout-signal";
import { YOUTUBE_PROVIDER_ID } from "./manifest";

const DEFAULT_INSTANCES_URL = "https://api.invidious.io/instances.json?sort_by=type,health,api";
const INSTANCE_COOLDOWN_MS = 5 * 60 * 1000;
/**
 * The registry lookup is the only fetch on the search path that was unbounded —
 * every Invidious data request already carries `INVIDIOUS_FETCH_TIMEOUT_MS`, but
 * this one inherited whatever the caller passed, which is often nothing. A hung
 * registry then stalls search itself, before a single instance is even tried.
 * Shorter than the data timeout on purpose: this is a lookup standing between
 * the user and their results, and a stale cache or the static fallback is a far
 * better answer than waiting.
 */
const INSTANCE_REGISTRY_TIMEOUT_MS = 5_000;

type InvidiousInstanceRecord = {
  readonly uri?: string;
  readonly api?: boolean;
};

type CachedInstances = {
  readonly fetchedAt: number;
  readonly instances: readonly string[];
};

/**
 * Keyed by registry URL, not a single slot.
 *
 * Production uses one URL, so a bare variable worked — but it meant any change
 * of `instancesUrl` silently answered from the previous registry's pool, and it
 * made every test in a file share one cache entry regardless of the URL each
 * one served.
 */
const MAX_CACHED_INSTANCE_REGISTRIES = 32;
const MAX_COOLDOWN_ENTRIES = 128;
const cachedInstancesByUrl = new Map<string, CachedInstances>();
const cooldownUntil = new Map<string, number>();

export type InvidiousInstancePoolOptions = {
  readonly instancesUrl?: string;
  readonly preferredInstanceUrl?: string;
  readonly now?: () => number;
  readonly signal?: AbortSignal;
};

export async function fetchHealthyInvidiousInstances(
  options: InvidiousInstancePoolOptions = {},
): Promise<readonly string[]> {
  const now = options.now?.() ?? Date.now();
  pruneExpiredCooldowns(now);
  if (options.preferredInstanceUrl?.trim()) {
    const preferred = normalizeInstanceUrl(options.preferredInstanceUrl);
    if ((cooldownUntil.get(preferred) ?? 0) <= now) {
      return [preferred];
    }
  }

  const instancesUrl = options.instancesUrl ?? DEFAULT_INSTANCES_URL;
  const cachedInstances = cachedInstancesByUrl.get(instancesUrl);
  if (cachedInstances && now - cachedInstances.fetchedAt < 15 * 60 * 1000) {
    return filterAvailableInstances(cachedInstances.instances, now);
  }

  let instances: readonly string[];
  try {
    const response = await fetch(instancesUrl, {
      headers: { Accept: "application/json" },
      signal: createTimeoutSignal(options.signal, INSTANCE_REGISTRY_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw providerHttpErrorForStatus({
        status: response.status,
        message: `Invidious instance list failed (${response.status})`,
        providerId: YOUTUBE_PROVIDER_ID,
        stage: "instance-list",
      });
    }
    const payload = await response.json();
    // A 200 carrying the wrong shape (`{}`, an object, a string) is as useless
    // as a failed fetch, and `selectReachableInstances` throwing on it outside
    // this block would skip the stale-cache fallback entirely. Parse and select
    // inside the try so malformed data takes the same recovery path.
    if (!Array.isArray(payload)) {
      throw new Error("Invidious instance list returned an unexpected shape");
    }
    instances = selectReachableInstances(
      payload as readonly (readonly [string, InvidiousInstanceRecord])[],
    );
  } catch (error) {
    // The registry is a directory, not the service. An expired directory still
    // names instances that very likely still work, so a slow or broken registry
    // should not take YouTube search down with it — same reasoning as the empty
    // -payload path below, applied to the fetch itself.
    if (options.signal?.aborted) throw error;
    const stale = cachedInstances ? filterAvailableInstances(cachedInstances.instances, now) : [];
    if (stale.length > 0) return stale;
    throw error;
  }

  // An empty selection is not a healthy pool.
  //
  // A 200 that yields zero reachable API instances means the registry is
  // degraded, or its shape changed, or everything it listed is unusable — none
  // of which is knowledge worth holding for the full TTL. Caching it made
  // `pickInvidiousInstance` throw "No healthy Invidious instances available"
  // from a *cached* empty pool for 15 minutes, so YouTube stayed broken long
  // after the registry recovered.
  //
  // Thrown requests and non-OK responses were already left uncached; this
  // closes the third path to the same state.
  if (instances.length === 0) {
    // A previous non-empty pool is better evidence than an empty one. Keep it
    // and let its own TTL expire rather than replacing it with nothing.
    return cachedInstances ? filterAvailableInstances(cachedInstances.instances, now) : [];
  }

  setBoundedMapEntry(
    cachedInstancesByUrl,
    instancesUrl,
    { fetchedAt: now, instances },
    MAX_CACHED_INSTANCE_REGISTRIES,
  );
  return filterAvailableInstances(instances, now);
}

export function markInvidiousInstanceFailure(instanceUrl: string, now = Date.now()): void {
  setBoundedMapEntry(
    cooldownUntil,
    normalizeInstanceUrl(instanceUrl),
    now + INSTANCE_COOLDOWN_MS,
    MAX_COOLDOWN_ENTRIES,
  );
}

export async function pickInvidiousInstance(
  options: InvidiousInstancePoolOptions = {},
): Promise<string> {
  const instances = await fetchHealthyInvidiousInstances(options);
  if (instances.length === 0) {
    throw new Error("No healthy Invidious instances available");
  }
  const [instance] = instances;
  if (!instance) {
    throw new Error("No healthy Invidious instances available");
  }
  return instance;
}

/** Overlay networks a plain machine has no route to; reaching them needs a proxy we never spawn. */
const UNREACHABLE_HOST_SUFFIXES = [".onion", ".i2p", ".ygg"] as const;

function isReachableInstance(url: string): boolean {
  // The public instance registry is attacker-influenced — anyone can list an
  // entry. Without the literal-target gate a listed "instance" could name a
  // LAN or link-local/metadata address and every pool fetch becomes an SSRF
  // into the user's network.
  if (blockedLiteralTargetReason(url) !== null) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return !UNREACHABLE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Pick the instances worth trying, reachability first.
 *
 * Upstream's `api` flag is not dependable in either direction: as of 2026-08 every
 * working clearnet instance reports `api: false` while the `api: true`/`null` entries
 * are Tor, I2P and Yggdrasil addresses. Filtering on `api` alone therefore yielded a
 * pool of exclusively unroutable hosts, and each search burned three 15s timeouts
 * before falling back. So reachability is the hard filter and `api` is only a
 * preference — applied when it actually selects something, ignored when it does not,
 * which keeps this correct whichever way upstream flips next.
 */
function selectReachableInstances(
  payload: readonly (readonly [string, InvidiousInstanceRecord])[],
): readonly string[] {
  const reachable = payload
    .map(([host, meta]) => ({ url: normalizeInstanceUrl(meta?.uri?.trim() || host), meta }))
    .filter((entry) => isReachableInstance(entry.url));
  const apiEnabled = reachable.filter((entry) => entry.meta?.api === true);
  const selected = apiEnabled.length > 0 ? apiEnabled : reachable;
  return [...new Set(selected.map((entry) => entry.url))];
}

function filterAvailableInstances(instances: readonly string[], now: number): readonly string[] {
  return instances.filter((instance) => (cooldownUntil.get(instance) ?? 0) <= now);
}

function pruneExpiredCooldowns(now: number): void {
  for (const [instance, until] of cooldownUntil) {
    if (until <= now) cooldownUntil.delete(instance);
  }
}

function normalizeInstanceUrl(value: string): string {
  const trimmedInput = value.trim();
  let end = trimmedInput.length;
  while (end > 0 && trimmedInput.charCodeAt(end - 1) === 47) end -= 1;
  const trimmed = trimmedInput.slice(0, end);
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  return `https://${trimmed}`;
}
