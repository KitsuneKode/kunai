import { defineProviderManifest } from "@kunai/core";

export const VUMETO_PROVIDER_ID = "vumeto" as const;

export const vumetoManifest = defineProviderManifest({
  id: VUMETO_PROVIDER_ID,
  displayName: "Vumeto",
  aliases: ["vumeto.live", "player.vumeto.live"],
  description: "Movies and series via Vumeto's Astra (stream-library) multi-audio HLS backend",
  domain: "vumeto.live",
  recommended: false,
  mediaKinds: ["movie", "series"],
  catalogIdentity: "tmdb",
  capabilities: ["source-resolve", "subtitle-resolve", "quality-ranked"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream", "resolve-subtitles", "health-check"],
      browserSafe: false,
      relaySafe: false,
      localOnly: true,
    },
  ],
  cachePolicy: {
    ttlClass: "stream-manifest",
    scope: "local",
    keyParts: [
      "provider",
      VUMETO_PROVIDER_ID,
      "media-kind",
      "title",
      "season",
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
  relaySafe: false,
  notes: [
    "Reads a per-page session meta token from player.vumeto.live/embed/{movie|tv}/... and calls /_player/resolve with provider=stream-library.",
    "Serves adaptive HLS on media.vumeto.live (often 720p-1080p, multi-audio and inline WebVTT subtitles) with image/png-labeled MPEG-TS segments.",
    "Local HTTP only: no browser, credentials, or relay.",
  ],
});
