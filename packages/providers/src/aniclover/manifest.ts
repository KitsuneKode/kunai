import { defineProviderManifest } from "@kunai/core";

export const ANICLOVER_PROVIDER_ID = "aniclover" as const;

export const anicloverManifest = defineProviderManifest({
  id: ANICLOVER_PROVIDER_ID,
  displayName: "Aniclover",
  aliases: ["aniclover.cc"],
  description: "Fast anime HLS (up to 1080p) with sub, dub, and multi-language soft subtitles",
  domain: "aniclover.cc",
  recommended: false,
  mediaKinds: ["anime"],
  catalogIdentity: "anilist",
  capabilities: ["source-resolve", "subtitle-resolve", "quality-ranked"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream", "resolve-subtitles", "health-check"],
      browserSafe: true,
      relaySafe: false,
      localOnly: true,
    },
  ],
  cachePolicy: {
    ttlClass: "stream-manifest",
    scope: "local",
    keyParts: [
      "provider",
      ANICLOVER_PROVIDER_ID,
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
  relaySafe: false,
});

// Read by the docs generator. The runtime picker uses knownIssue.
export const anicloverDocumentation = {
  notes: [
    "Queries `GET /api/stream?anilistId={id}&ep={ep}&track={sub|dub}` with standard browser Origin, Referer, and Sec-Fetch-* headers.",
    "Keeps the short-lived `ac_ss` session cookie returned by `/api/stream` in memory and forwards it with the HLS master and VTT subtitle requests.",
    "Because streams require session Cookie and Sec-Fetch-* headers, playback is desktop mpv/CLI only.",
  ],
} as const;
