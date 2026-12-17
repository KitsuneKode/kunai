import { defineProviderManifest } from "@kunai/core";

export const ANIMEONSEN_PROVIDER_ID = "animeonsen" as const;

export const animeonsenManifest = defineProviderManifest({
  id: ANIMEONSEN_PROVIDER_ID,
  displayName: "AnimeOnsen",
  aliases: ["animeonsen.xyz"],
  description:
    "Anime through AnimeOnsen's original self-hosted v4 JSON API, MPEG-DASH, and native ASS softsubs",
  domain: "animeonsen.xyz",
  recommended: true,
  mediaKinds: ["anime"],
  catalogIdentity: "anilist",
  capabilities: ["search", "episode-list", "source-resolve", "subtitle-resolve", "quality-ranked"],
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
      relaySafe: false,
      localOnly: true,
    },
  ],
  cachePolicy: {
    ttlClass: "stream-manifest",
    scope: "local",
    keyParts: [
      "provider",
      ANIMEONSEN_PROVIDER_ID,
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
    "Self-hosted anime origin independent of HiAnime/Anidap/AllAnime mirrors.",
    "Pure JSON v4 search & video endpoints verified against MAL identity.",
    "Ships direct MPEG-DASH manifests and multi-language native ASS softsubs.",
  ],
});
