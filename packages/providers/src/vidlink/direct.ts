import {
  type CoreProviderModule,
  createDeadlineSignal,
  providerCycleCandidateTimeoutMs,
  providerAttemptTimeoutMs,
  setBoundedMapEntry,
} from "@kunai/core";
import type {
  EndpointFailureClass,
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
} from "@kunai/types";
import {
  httpStatusIsRetryable,
  httpStatusToResolveErrorCode,
  ProviderHttpError,
} from "@kunai/types";

import { providerFetch } from "../runtime/fetch";
import {
  directStreamFetchSignal,
  resolveDirectStreamSource,
  type DirectStreamInput,
  type DirectStreamPayload,
  type DirectSubtitleInput,
} from "../shared/direct-stream-source";
import {
  expandHlsMasterInventory,
  isHlsDeadHostStatus,
  looksLikeHlsMasterUrl,
} from "../shared/hls-ladder";
import { requireEffectiveProviderHost, getProviderCryptoOverride } from "../shared/hotfix-runtime";
import { readJsonObjectBody } from "../shared/json-body";
import { isSafeManifestHttpsUrl } from "../shared/manifest-bundle";
import { sleepAbortable } from "../shared/timeout-signal";
import { trimTrailingSlashes } from "../shared/trim-trailing-slashes";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { vidlinkManifest, VIDLINK_PROVIDER_ID } from "./manifest";

export { VIDLINK_PROVIDER_ID };

/**
 * Third-party single point of failure: VidLink cannot build a source path
 * without an enc-dec.app encryption, and there is no local equivalent — the
 * scheme is theirs, so Kunai must not invent one. The outage fallback is the
 * memo below, not a second encryptor: enc-dec output is a deterministic
 * function of the tmdb id, so a value cached inside its own 30-minute TTL
 * keeps resolving through an enc-dec.app outage with no new network
 * dependency. Past the TTL the lane fails with a structured `enc-dec` error
 * naming enc-dec.app (see `encryptTmdbId`) so the outage reads as a
 * third-party dependency, never as a title miss.
 */
const ENC_DEC_BASE = "https://enc-dec.app/api";
/** Playback environment VidLink maps to its DASH + signed-cookie delivery path. */
const VIDLINK_PLAYBACK_ENVIRONMENT = "webkit";
const VIDLINK_API_BASE = "https://vidlink.pro/api/b";
const VIDLINK_ORIGIN = "https://vidlink.pro";

export function effectiveVidlinkApiBase(): string {
  const host = requireEffectiveProviderHost(VIDLINK_PROVIDER_ID, [VIDLINK_API_BASE]);
  const trimmed = trimTrailingSlashes(host);
  if (trimmed.includes("/api/")) return trimmed;
  if (trimmed.endsWith("/api")) return `${trimmed}/b`;
  return `${trimmed}/api/b`;
}

export function effectiveVidlinkOrigin(): string {
  try {
    return new URL(effectiveVidlinkApiBase()).origin;
  } catch {
    return VIDLINK_ORIGIN;
  }
}

export function effectiveVidlinkReferer(): string {
  return `${effectiveVidlinkOrigin()}/`;
}

export function effectiveVidlinkEncDecBase(): string {
  const override = getProviderCryptoOverride(VIDLINK_PROVIDER_ID, "encDecBase", ENC_DEC_BASE);
  return isSafeManifestHttpsUrl(override) ? trimTrailingSlashes(override) : ENC_DEC_BASE;
}
const USER_AGENT = CHROME_137_USER_AGENT;
const VIDLINK_FETCH_TIMEOUT_MS = 20_000;
const ENC_DEC_CACHE_TTL_MS = 30 * 60_000;
/**
 * Cap on memoized enc-dec results. Entries are tiny, but an unbounded
 * module-level Map grows for the whole process lifetime, and a long browsing
 * session touches many titles. Evicts oldest-first via Map insertion order.
 */
const ENC_DEC_CACHE_MAX_ENTRIES = 256;
/**
 * enc-dec's output is a deterministic encryption of the tmdb id, so persisting
 * it within its own 30-minute TTL is safe — it is not a signed URL or a
 * per-session credential. The in-memory Map stays L1 so a hot loop never
 * round-trips SQLite.
 */
const ENC_DEC_PERSIST_NAMESPACE = "vidlink:enc-dec";

const encDecCache = new Map<string, { result: string; expiresAt: number }>();

const VIDLINK_API_ENDPOINT = "vidlink.pro";
const ENC_DEC_ENDPOINT = "enc-dec.app";

function effectiveVidlinkApiEndpoint(): string {
  try {
    return new URL(effectiveVidlinkApiBase()).hostname;
  } catch {
    return VIDLINK_API_ENDPOINT;
  }
}

function effectiveVidlinkEncDecEndpoint(): string {
  try {
    return new URL(effectiveVidlinkEncDecBase()).hostname;
  } catch {
    return ENC_DEC_ENDPOINT;
  }
}

function encDecCacheKey(encDecBase: string, tmdbId: number): string {
  return encDecBase === ENC_DEC_BASE ? String(tmdbId) : `${encDecBase}|${tmdbId}`;
}

let vidlinkRetrySleepImpl: (ms: number, signal?: AbortSignal) => Promise<void> = sleepAbortable;
const vidlinkRetrySleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  vidlinkRetrySleepImpl(ms, signal);

/** Test seam: replace the retry sleep (restore with the default afterwards). */
export function setVidlinkRetrySleepForTest(sleep: typeof vidlinkRetrySleepImpl | null): void {
  vidlinkRetrySleepImpl = sleep ?? sleepAbortable;
}

/**
 * Maximum inline wait. A longer server throttle yields to provider fallback;
 * it must never be shortened into permission to retry before the server allows.
 */
const VIDLINK_429_MAX_BACKOFF_MS = 10_000;

/**
 * Parse a `Retry-After` response header (delta-seconds or HTTP-date) into a
 * millisecond backoff. Absent or unparseable values are 0 — the caller
 * falls back to its fixed retry sleep.
 */
export function parseVidlinkRetryAfterMs(value: string | null, nowMs: number = Date.now()): number {
  if (!value) return 0;
  const trimmed = value.trim();
  if (!trimmed) return 0;
  const deltaSeconds = Number(trimmed);
  if (Number.isFinite(deltaSeconds) && deltaSeconds >= 0) {
    return Math.floor(deltaSeconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(dateMs - nowMs, 0);
  }
  return 0;
}

/**
 * Endpoint-health adapter for VidLink's two hard dependencies. Unlike Videasy
 * there is no pre-existing in-memory tracker to fall back on, so a missing
 * port simply means no quarantine — matching the pre-port behavior.
 */
function createVidlinkEndpointHealth(context: ProviderRuntimeContext) {
  const port = context.endpointHealth;
  return {
    shouldTry(endpoint: string): boolean {
      return port ? port.shouldTry(VIDLINK_PROVIDER_ID, endpoint) : true;
    },
    recordSuccess(endpoint: string): void {
      port?.recordSuccess(VIDLINK_PROVIDER_ID, endpoint);
    },
    recordFailure(endpoint: string, info: { class: EndpointFailureClass; titleId?: string }): void {
      port?.recordFailure(VIDLINK_PROVIDER_ID, endpoint, {
        class: info.class,
        titleId: info.titleId,
        at: context.now(),
      });
    },
  };
}

/**
 * Which failures are endpoint evidence. A `not-found` is the service saying it
 * does not carry this title — title-shaped, not health-shaped — so it must
 * never quarantine the host. Throttles and transport problems cool off;
 * sustained 5xx earns the longer server-error quarantine.
 */
function vidlinkFailureClass(code: ProviderHttpError["code"]): EndpointFailureClass | undefined {
  if (code === "provider-unavailable") return "server-error";
  if (
    code === "rate-limited" ||
    code === "blocked" ||
    code === "timeout" ||
    code === "network-error"
  ) {
    return "transient";
  }
  return undefined;
}

function vidlinkHttpError(status: number, endpoint: string, stage: string): ProviderHttpError {
  return new ProviderHttpError({
    providerId: VIDLINK_PROVIDER_ID,
    stage,
    status,
    message: `${endpoint} returned HTTP ${status}`,
    code: httpStatusToResolveErrorCode(status),
    retryable: httpStatusIsRetryable(status),
  });
}

/** Test-only: drop the L1 enc-dec map so the persistent cache path is observable. */
export function clearVidlinkEncDecCacheForTest(): void {
  encDecCache.clear();
}

function rememberEncDecResult(
  context: ProviderRuntimeContext,
  cacheKey: string,
  result: string,
): void {
  // Refresh insertion order so re-encrypted ids are treated as recently used.
  setBoundedMapEntry(
    encDecCache,
    cacheKey,
    { result, expiresAt: Date.now() + ENC_DEC_CACHE_TTL_MS },
    ENC_DEC_CACHE_MAX_ENTRIES,
  );
  void context.cache
    ?.write(ENC_DEC_PERSIST_NAMESPACE, cacheKey, result, ENC_DEC_CACHE_TTL_MS)
    .catch(() => {});
}

interface VidlinkCaption {
  readonly url: string;
  readonly language?: string;
  readonly type?: string;
}

interface VidlinkStream {
  readonly type?: "hls" | "file" | "dash";
  readonly playlist?: string;
  readonly qualities?: Record<string, { url: string; type?: string } | undefined>;
  readonly captions?: readonly VidlinkCaption[];
  readonly headers?: Record<string, string>;
  /** CloudFront signed cookies for the manifest host; 403 without them. */
  readonly playlistHeaders?: Record<string, string>;
  readonly playbackMetadata?: {
    readonly format?: string;
    readonly codecName?: string;
    readonly resolutions?: readonly string[];
  };
}

export function mergeVidlinkStreamHeaders(
  stream: Pick<VidlinkStream, "playlistHeaders" | "headers">,
): Record<string, string> {
  const byLower = new Map<string, [string, string]>();
  const setAll = (source: Record<string, string> | undefined) => {
    if (!source) return;
    for (const [name, value] of Object.entries(source)) {
      byLower.set(name.toLowerCase(), [name, value]);
    }
  };
  setAll({
    referer: effectiveVidlinkReferer(),
    origin: effectiveVidlinkOrigin(),
    "user-agent": USER_AGENT,
  });
  setAll(stream.playlistHeaders);
  setAll(stream.headers);
  return Object.fromEntries(byLower.values());
}

export const vidlinkProviderModule: CoreProviderModule = {
  providerId: VIDLINK_PROVIDER_ID,
  manifest: vidlinkManifest,
  resolve: resolveVidlinkDirect,
};

export function resolveVidlinkDirect(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<ProviderResolveResult> {
  return resolveDirectStreamSource({
    providerId: VIDLINK_PROVIDER_ID,
    host: "vidlink.pro",
    label: "VidLink",
    input,
    context,
    resolveGateProbe: true,
    fetchPayload: async ({ tmdbId, season, episode, input: resolveInput, context: ctx }) => {
      // A cold lookup can consume the whole attempt. Skip it when the catalog
      // is already cooling down, and reserve time for the catalog and media probe.
      checkCatalogHealth(ctx);
      const priority = resolveInput.startupPriority ?? "balanced";
      const budget = providerCycleCandidateTimeoutMs(priority, VIDLINK_FETCH_TIMEOUT_MS);
      const start = performance.now();
      const lookup = createDeadlineSignal(ctx.signal, budget);
      let encryptedId: string;
      try {
        encryptedId = await encryptTmdbId(
          ctx,
          tmdbId,
          lookup.signal,
          resolveInput.title.id,
          start + budget,
        );
        lookup.signal.throwIfAborted();
      } catch (error) {
        if (!lookup.timedOut() || ctx.signal?.aborted) throw error;
        const endpoint = effectiveVidlinkEncDecEndpoint();
        createVidlinkEndpointHealth(ctx).recordFailure(endpoint, {
          class: "transient",
          titleId: resolveInput.title.id,
        });
        throw new ProviderHttpError({
          providerId: VIDLINK_PROVIDER_ID,
          stage: "enc-dec",
          code: "timeout",
          message: `${endpoint} lookup timed out`,
          retryable: true,
        });
      } finally {
        lookup.release();
      }
      const path =
        resolveInput.mediaKind === "movie"
          ? `movie/${encryptedId}`
          : `tv/${encryptedId}/${season}/${episode}`;

      const response = await fetchVidlinkApi(
        ctx,
        `${effectiveVidlinkApiBase()}/${path}`,
        ctx.signal,
        resolveInput.title.id,
        start + providerAttemptTimeoutMs(priority),
      );

      const data = await readJsonObjectBody<{ stream?: VidlinkStream }>(response);
      const stream = data?.stream;
      if (!stream) return null;

      const streams: DirectStreamInput[] = [];
      const manifestSubtitles: DirectSubtitleInput[] = [];
      if (stream.type === "file" && stream.qualities) {
        for (const [quality, file] of Object.entries(stream.qualities)) {
          if (file?.url) streams.push({ url: file.url, qualityHint: quality });
        }
      }
      if (stream.playlist) {
        const playlistHeaders = mergeVidlinkStreamHeaders(stream);
        if (looksLikeHlsMasterUrl(stream.playlist) || /\.m3u8(?:[?#]|$)/i.test(stream.playlist)) {
          const inventory = await expandHlsMasterInventory({
            resolvesLocally: ctx.fetch?.resolvesLocally,
            fetch: (url: string, init?: RequestInit) =>
              providerFetch(ctx, url, {
                ...init,
                headers: {
                  ...playlistHeaders,
                  ...(init?.headers as Record<string, string> | undefined),
                },
                signal: directStreamFetchSignal(ctx.signal, VIDLINK_FETCH_TIMEOUT_MS),
              }),
            masterUrl: stream.playlist,
            headers: playlistHeaders,
            signal: ctx.signal,
          });
          // A dead host (5xx / 404 / 410) fails identically in mpv — dropping
          // the row beats emitting an `auto` fallback to a corpse URL. Ambiguous
          // failures (403 / timeout / non-master) still fall back because
          // gatekept CDNs reject expansion yet play once headers ride along.
          if (
            inventory.probe.kind !== "http-error" ||
            !isHlsDeadHostStatus(inventory.probe.httpStatus)
          ) {
            for (const variant of inventory.variants) {
              streams.push({
                url: variant.url,
                qualityHint: variant.qualityLabel,
                dynamicRange: variant.dynamicRange,
                audioLanguages:
                  inventory.audioLanguages.length > 0 ? inventory.audioLanguages : undefined,
              });
            }
            // Rendition playlists the provider didn't list in `captions` still
            // belong in subtitle inventory — the Tracks panel reads it.
            for (const track of inventory.subtitleTracks) {
              manifestSubtitles.push({
                url: track.url,
                language: track.language,
                label: track.label,
              });
            }
          }
        } else {
          // No representation constraint is carried to playback for remote
          // MPDs. A declared ceiling is not a selected quality: keep one Auto
          // URL rather than manufacturing duplicate URLs or fragment selectors.
          streams.push({ url: stream.playlist, qualityHint: "auto" });
        }
      }

      const payload: DirectStreamPayload = {
        streams,
        // Provider captions first, then master-manifest rendition subs —
        // normalizeSubtitles dedupes by URL so overlapping entries collapse.
        subtitles: [
          ...(stream.captions ?? []).map((caption) => ({
            url: caption.url,
            language: caption.language,
            type: caption.type,
          })),
          ...manifestSubtitles,
        ],
        headers: mergeVidlinkStreamHeaders(stream),
      };
      return payload;
    },
  });
}

function checkCatalogHealth(context: ProviderRuntimeContext) {
  const endpointHealth = createVidlinkEndpointHealth(context);
  const apiEndpoint = effectiveVidlinkApiEndpoint();
  if (!endpointHealth.shouldTry(apiEndpoint)) {
    throw new ProviderHttpError({
      providerId: VIDLINK_PROVIDER_ID,
      stage: "api",
      message: `${apiEndpoint} is quarantined after recent failures`,
      code: "provider-unavailable",
      retryable: true,
    });
  }
  return { endpointHealth, apiEndpoint };
}

/** Fetch VidLink API with retry on 5xx, inside the endpoint quarantine. */
async function fetchVidlinkApi(
  context: ProviderRuntimeContext,
  url: string,
  signal: AbortSignal | undefined,
  titleId: string | undefined,
  deadline: number,
): Promise<Response> {
  const { endpointHealth, apiEndpoint } = checkCatalogHealth(context);
  const maxAttempts = 2;
  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await providerFetch(context, url, {
        headers: {
          accept: "*/*",
          "accept-language": "en-US,en;q=0.9",
          referer: effectiveVidlinkReferer(),
          origin: effectiveVidlinkOrigin(),
          "user-agent": USER_AGENT,
          // Ask for the browser playback path. Without this VidLink answers with
          // `deliveryType: "file"` — direct MP4s on bcdn.hakunaymatata.com that
          // are flagged `requiresProxy` and answer 429 to every non-browser
          // client, so the lane resolved and then could not play. `webkit`
          // returns a DASH manifest on sacdn.hakunaymatata.com whose CloudFront
          // cookies arrive in `playlistHeaders`, and that plays directly.
          "x-playback-environment": VIDLINK_PLAYBACK_ENVIRONMENT,
        },
        signal: directStreamFetchSignal(signal, VIDLINK_FETCH_TIMEOUT_MS),
      });
      if (response.ok) {
        endpointHealth.recordSuccess(apiEndpoint);
        return response;
      }
      await response.body?.cancel().catch(() => undefined);
      const error = vidlinkHttpError(response.status, apiEndpoint, "api");
      const willRetry =
        attempt < maxAttempts && (response.status >= 500 || response.status === 429);
      if (response.status === 429 && willRetry && !signal?.aborted) {
        // Honor the throttle window BEFORE quarantining/retrying: the next
        // attempt fired inside the cooldown burns for another 429, which is
        // how a throttled host used to eat every candidate in a row. Without a
        // usable header the fixed retry sleep still spaces the attempts.
        const backoffMs = parseVidlinkRetryAfterMs(response.headers.get("retry-after")) || 500;
        if (backoffMs > VIDLINK_429_MAX_BACKOFF_MS || performance.now() + backoffMs >= deadline) {
          endpointHealth.recordFailure(apiEndpoint, { class: "transient", titleId });
          lastError = error;
          break;
        }
        await vidlinkRetrySleep(backoffMs, signal);
        signal?.throwIfAborted();
      }
      if (!signal?.aborted) {
        const failureClass = vidlinkFailureClass(error.code);
        if (failureClass)
          endpointHealth.recordFailure(apiEndpoint, { class: failureClass, titleId });
      }
      if (willRetry && !signal?.aborted) {
        lastError = error;
        if (response.status >= 500) {
          await vidlinkRetrySleep(500, signal);
          signal?.throwIfAborted();
        }
        continue;
      }
      throw error;
    } catch (error) {
      if (error instanceof ProviderHttpError && !error.retryable) {
        throw error;
      }
      if (!(error instanceof ProviderHttpError) && !signal?.aborted) {
        endpointHealth.recordFailure(apiEndpoint, { class: "transient", titleId });
      }
      if (attempt >= maxAttempts || signal?.aborted) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
      await vidlinkRetrySleep(500, signal);
      signal?.throwIfAborted();
    }
  }
  throw lastError ?? new Error("VidLink API fetch failed");
}

/** Encrypt the TMDB id via enc-dec.app, which VidLink requires for its source path. */
async function encryptTmdbId(
  context: ProviderRuntimeContext,
  tmdbId: number,
  signal: AbortSignal,
  titleId: string | undefined,
  deadline: number,
): Promise<string> {
  signal.throwIfAborted();
  const encDecBase = effectiveVidlinkEncDecBase();
  const encDecEndpoint = effectiveVidlinkEncDecEndpoint();
  const cacheKey = encDecCacheKey(encDecBase, tmdbId);
  const cached = encDecCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.result;
  const persisted = await context.cache
    ?.read<string>(ENC_DEC_PERSIST_NAMESPACE, cacheKey)
    .catch(() => null);
  signal.throwIfAborted();
  if (persisted) {
    // L1 only — re-writing the port entry here would restart its TTL and let a
    // repeatedly-read value outlive the 30-minute window indefinitely.
    setBoundedMapEntry(
      encDecCache,
      cacheKey,
      { result: persisted, expiresAt: Date.now() + ENC_DEC_CACHE_TTL_MS },
      ENC_DEC_CACHE_MAX_ENTRIES,
    );
    return persisted;
  }

  const endpointHealth = createVidlinkEndpointHealth(context);
  if (!endpointHealth.shouldTry(encDecEndpoint)) {
    throw new ProviderHttpError({
      providerId: VIDLINK_PROVIDER_ID,
      stage: "enc-dec",
      message: `${encDecEndpoint} is quarantined after recent failures`,
      code: "provider-unavailable",
      retryable: true,
    });
  }

  const maxAttempts = 2;
  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await providerFetch(context, `${encDecBase}/enc-vidlink?text=${tmdbId}`, {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        const error = vidlinkHttpError(response.status, encDecEndpoint, "enc-dec");
        if (response.status === 429 && attempt < maxAttempts && !signal?.aborted) {
          // Same throttle contract as the VidLink API path: wait out the
          // server's window BEFORE quarantining and retrying, instead of
          // burning the retry inside the cooldown. `continue` skips the catch
          // below so the backoff is not followed by a second fixed sleep.
          const backoffMs = parseVidlinkRetryAfterMs(response.headers.get("retry-after")) || 500;
          if (backoffMs > VIDLINK_429_MAX_BACKOFF_MS || performance.now() + backoffMs >= deadline) {
            endpointHealth.recordFailure(encDecEndpoint, { class: "transient", titleId });
            lastError = error;
            break;
          }
          await vidlinkRetrySleep(backoffMs, signal);
          signal?.throwIfAborted();
          const failureClass = vidlinkFailureClass(error.code);
          if (failureClass) {
            endpointHealth.recordFailure(encDecEndpoint, { class: failureClass, titleId });
          }
          lastError = error;
          continue;
        }
        throw error;
      }
      // SAFETY: response.json() resolves to the parsed document; result is checked optional.
      const data = (await response.json()) as { result?: string };
      if (!data?.result) {
        // A 200 without `result` is response-shape drift, not a network blip —
        // classify parse so the cycle records it honestly instead of retrying.
        throw new ProviderHttpError({
          providerId: VIDLINK_PROVIDER_ID,
          stage: "enc-dec",
          status: response.status,
          message: `${encDecEndpoint} did not return an encrypted id`,
          code: "parse-failed",
          retryable: false,
        });
      }
      // TTL runs from when the value was received, not from when the request
      // started — a slow request must not shorten its own cache lifetime.
      signal.throwIfAborted();
      rememberEncDecResult(context, cacheKey, data.result);
      endpointHealth.recordSuccess(encDecEndpoint);
      return data.result;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ProviderHttpError && !error.retryable) {
        throw error;
      }
      if (!signal?.aborted) {
        const failureClass =
          error instanceof ProviderHttpError ? vidlinkFailureClass(error.code) : "transient";
        if (failureClass) {
          endpointHealth.recordFailure(encDecEndpoint, { class: failureClass, titleId });
        }
      }
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt < maxAttempts && !signal?.aborted) {
        await vidlinkRetrySleep(500, signal);
        signal?.throwIfAborted();
      }
    }
  }
  // A classified upstream error keeps its own code (5xx → provider-unavailable,
  // which already fed the endpoint quarantine above). Anything else is wrapped
  // so the failure names the third-party dependency that actually failed —
  // without this the lane would report a bare network-error and read as a
  // title miss.
  if (lastError instanceof ProviderHttpError) throw lastError;
  throw new ProviderHttpError({
    providerId: VIDLINK_PROVIDER_ID,
    stage: "enc-dec",
    message: `third-party enc-dec.app encryption failed after retries: ${lastError?.message ?? "unknown error"}`,
    code: "network-error",
    retryable: true,
  });
}
