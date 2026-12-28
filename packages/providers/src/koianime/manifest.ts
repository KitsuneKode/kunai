import { defineProviderManifest } from "@kunai/core";

export const KOIANIME_PROVIDER_ID = "koianime" as const;

export const koianimeManifest = defineProviderManifest({
  id: KOIANIME_PROVIDER_ID,
  displayName: "KOIanime",
  aliases: ["koianime.lol"],
  description: "Dual-audio anime HLS (1080p) with styled ASS/SRT subtitles via FlixCloud",
  domain: "koianime.lol",
  recommended: false,
  mediaKinds: ["anime"],
  catalogIdentity: "anilist",
  capabilities: ["source-resolve", "subtitle-resolve", "quality-ranked"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream", "resolve-subtitles", "health-check"],
      browserSafe: true,
      relaySafe: true,
      localOnly: false,
    },
  ],
  cachePolicy: {
    ttlClass: "stream-manifest",
    scope: "local",
    keyParts: [
      "provider",
      KOIANIME_PROVIDER_ID,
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
  browserSafe: true,
  relaySafe: true,
  relayProfile: {
    upstreamHosts: ["koianime.lol"],
  },
});

// Read by the docs generator. The runtime picker uses knownIssue.
export const koianimeDocumentation = {
  notes: [
    "Queries `hd1` by AniList id, episode, and `sub` or `dub`. KOIanime proxies the FlixCloud HLS master as plain `#EXTM3U` carrying both `jpn` and `eng` audio tracks when available.",
    "External subtitles are served directly from `lostdreamland.cc` (`.ass` and `.srt`), with full translations sorted ahead of signs/songs, forced, OCR, and AI dubtitle tracks.",
    "Other KOIanime slots (`hd2`–`hd4`) are skipped because they returned empty, 502, or 501 (protected gate player).",
  ],
} as const;
