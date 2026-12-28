import { createHash } from "node:crypto";

import { createKeyedJoiner } from "@/infra/concurrency/keyed-joiner";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import { DEFAULT_YOUTUBE_EXTRACTOR_ARGS } from "@kunai/config";
import {
  configureYoutubeProvider,
  createYoutubeMetadataService,
  earliestYoutubeMetadataExpiryMs,
  parseCachedYoutubeMetadata,
  YOUTUBE_DIRECT_URL_EXPIRY_MARGIN_MS,
  YOUTUBE_METADATA_TTL_MS,
  YOUTUBE_METADATA_SCHEMA_VERSION,
} from "@kunai/providers/youtube";
import type { YoutubeVideoMetadata } from "@kunai/providers/youtube";
import { YoutubeMetadataCacheRepository, type KunaiDatabase } from "@kunai/storage";

export { YOUTUBE_METADATA_TTL_MS };

function computeYoutubeConfigFingerprint(meta: KitsuneConfig["youtubeMetadata"]): string {
  const poToken = meta?.poToken ?? "";
  return JSON.stringify({
    instanceUrl: meta?.instanceUrl ?? "",
    pipedApiUrl: meta?.pipedApiUrl ?? "",
    cookiesFromBrowser: meta?.cookiesFromBrowser ?? "",
    cookiesFile: meta?.cookiesFile ?? "",
    extractorArgs: meta?.extractorArgs ?? "",
    // Hash the vaulted PO token before persisting the cache-invalidation
    // fingerprint to SQLite so plaintext never lands in kunai-cache.sqlite.
    poTokenHash: poToken ? createHash("sha256").update(poToken).digest("hex") : "",
    sponsorblockRemove: meta?.sponsorblockRemove ?? "",
  });
}

export function applyYoutubeProviderConfig(
  config: Pick<KitsuneConfig, "youtubeMetadata">,
  cacheDb: KunaiDatabase,
  options: { readonly purgeCache?: boolean } = {},
): void {
  const youtubeMetadataCache = new YoutubeMetadataCacheRepository(cacheDb);
  const currentFingerprint = computeYoutubeConfigFingerprint(config.youtubeMetadata);

  let drifted = false;
  try {
    const row = cacheDb
      .query<{ payload_json: string }, [string, string]>(
        "SELECT payload_json FROM provider_cache WHERE namespace = ? AND cache_key = ?",
      )
      .get("youtube_config", "fingerprint");
    if (row && row.payload_json !== currentFingerprint) {
      drifted = true;
    }
  } catch {
    // Best-effort in unmigrated or mock databases
  }

  if (options.purgeCache || drifted) {
    youtubeMetadataCache.purgeAll();
  }

  try {
    const nowIso = new Date().toISOString();
    const farFuture = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
    cacheDb
      .query(
        `INSERT INTO provider_cache (namespace, cache_key, payload_json, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(namespace, cache_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           created_at = excluded.created_at`,
      )
      .run("youtube_config", "fingerprint", currentFingerprint, farFuture, nowIso);
  } catch {
    // Best-effort tracking
  }

  const cachePort = {
    get(videoId: string): YoutubeVideoMetadata | null {
      const record = youtubeMetadataCache.get(videoId, new Date().toISOString());
      if (!record) return null;
      try {
        const parsed: unknown = JSON.parse(record.payloadJson);
        if (
          parsed &&
          typeof parsed === "object" &&
          "schemaVersion" in parsed &&
          parsed.schemaVersion === YOUTUBE_METADATA_SCHEMA_VERSION
        ) {
          return parsed as YoutubeVideoMetadata;
        }
      } catch {
        // fall through to legacy normalize
      }
      const normalized = parseCachedYoutubeMetadata(record.payloadJson, videoId);
      if (normalized) {
        cachePort.set(videoId, normalized);
      }
      return normalized;
    },
    set(videoId: string, metadata: YoutubeVideoMetadata): void {
      if (metadata.isLive || metadata.liveStatus === "is_upcoming") return;
      const nowMs = Date.now();
      const earliestUrlExpiry = earliestYoutubeMetadataExpiryMs(metadata);
      const maxExpiryMs =
        earliestUrlExpiry !== undefined
          ? Math.min(
              nowMs + YOUTUBE_METADATA_TTL_MS,
              earliestUrlExpiry - YOUTUBE_DIRECT_URL_EXPIRY_MARGIN_MS,
            )
          : nowMs + YOUTUBE_METADATA_TTL_MS;
      if (maxExpiryMs <= nowMs) return;
      youtubeMetadataCache.upsert({
        videoId,
        payloadJson: JSON.stringify(metadata),
        source: "yt-dlp",
        fetchedAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(maxExpiryMs).toISOString(),
      });
    },
    delete(videoId: string): void {
      youtubeMetadataCache.delete(videoId);
    },
  };

  const joiner = createKeyedJoiner<YoutubeVideoMetadata | null>();
  const metadataService = createYoutubeMetadataService({
    cache: cachePort,
    retryWithYtDlpClients: config.youtubeMetadata.extractorArgs === DEFAULT_YOUTUBE_EXTRACTOR_ARGS,
    join: (videoId, work, signal) => joiner.join(videoId, work, { signal }),
    extractOptions: {
      cookiesFromBrowser: config.youtubeMetadata.cookiesFromBrowser,
      cookiesFile: config.youtubeMetadata.cookiesFile,
      extractorArgs: config.youtubeMetadata.extractorArgs,
      poToken: config.youtubeMetadata.poToken,
    },
  });

  configureYoutubeProvider({
    invidiousInstanceUrl: config.youtubeMetadata.instanceUrl,
    pipedApiUrl: config.youtubeMetadata.pipedApiUrl,
    cookiesFromBrowser: config.youtubeMetadata.cookiesFromBrowser,
    cookiesFile: config.youtubeMetadata.cookiesFile,
    extractorArgs: config.youtubeMetadata.extractorArgs,
    poToken: config.youtubeMetadata.poToken,
    sponsorblockRemove: config.youtubeMetadata.sponsorblockRemove,
    audioOnly: config.youtubeMetadata.audioOnly === true,
    metadataService,
  });
}
