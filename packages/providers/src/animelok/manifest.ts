import { defineProviderManifest } from "@kunai/core";

export const ANIMELOK_PROVIDER_ID = "animelok" as const;

export const animelokManifest = defineProviderManifest({
  id: ANIMELOK_PROVIDER_ID,
  displayName: "AnimeLok",
  aliases: ["animelok.cc"],
  description: "Multi-language anime matched by AniList episode with Ravok playback",
  domain: "animelok.cc",
  recommended: false,
  mediaKinds: ["anime"],
  catalogIdentity: "anilist",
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
      ANIMELOK_PROVIDER_ID,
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
});
