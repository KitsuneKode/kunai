import { defineProviderManifest } from "@kunai/core";

export const ALLANIME_PROVIDER_ID = "allanime" as const;

export const allanimeManifest = defineProviderManifest({
  id: ALLANIME_PROVIDER_ID,
  displayName: "AllManga",
  aliases: ["AllAnime"],
  description: "Anime with subtitles or dubbed",
  domain: "mkissa.to",
  recommended: false,
  mediaKinds: ["anime"],
  catalogIdentity: "provider-native",
  capabilities: ["search", "episode-list", "source-resolve", "subtitle-resolve", "multi-source"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: [
        "search",
        "list-episodes",
        "resolve-stream",
        "resolve-subtitles",
        "health-check",
      ],
      browserSafe: false,
      relaySafe: true,
      localOnly: true,
    },
  ],
  cachePolicy: {
    ttlClass: "stream-manifest",
    scope: "local",
    keyParts: [
      "provider",
      ALLANIME_PROVIDER_ID,
      "anime",
      "title",
      "episode",
      "audio",
      "subtitle",
      "quality",
      "startup",
      "source",
      "stream",
    ],
    allowStale: true,
  },
  browserSafe: false,
  // Metadata RPC is the relay use case. Stream tokens stay IP-bound and direct.
  relaySafe: true,
  relayProfile: {
    upstreamHosts: [
      "api.mkissa.net",
      "mkissa.to",
      "cdn.mkissa.net",
      "allanime.day",
      "wp.youtube-anime.com",
    ],
    defaultHeaders: {
      Referer: "https://mkissa.to",
    },
  },
});

// Read by the docs generator. The runtime picker uses knownIssue.
export const allanimeDocumentation = {
  notes: [
    "AllManga-compatible client uses local fetch/decode logic for search, catalog, and source resolution.",
    "The active CLI path is browserless; unsupported extracted embeds should return deterministic failure.",
    "Source inventory: Default, Yt-mp4, S-mp4, Mp4 (mp4upload scrape), Luf-Mp4, Ak. Filemoon is gone.",
    "2026-10: mkissa crypto rotates buildId + every derivation constant together (81 → 119 → 140 → 171 → 177 → 181 → 189; 177 moved the boot payload to group/lane/host/buildId/epoch and added an env-gated mask XOR; 181 moved it to buildId:group:host:epoch:lane; 189 moved it to epoch|lane|group|host|buildId). GET persisted queries miss on 189, so episode resolve POSTs the desktop document once. Pinning the buildId alone is rejected invalid_boot_token. ani-cli v5 moved primary to anidb.app.",
  ],
} as const;
