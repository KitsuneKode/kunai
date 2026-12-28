import { defineProviderManifest } from "@kunai/core";

export const ANIMESALT_PROVIDER_ID = "animesalt" as const;

export const animesaltManifest = defineProviderManifest({
  id: ANIMESALT_PROVIDER_ID,
  displayName: "Anime Salt",
  aliases: ["animesalt.cx"],
  description: "Anime matched by series name, season and episode with Ravok playback",
  domain: "animesalt.cx",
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
      ANIMESALT_PROVIDER_ID,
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
