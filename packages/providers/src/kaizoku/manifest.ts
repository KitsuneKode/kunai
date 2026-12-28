import { defineProviderManifest } from "@kunai/core";

export const KAIZOKU_PROVIDER_ID = "kaizoku" as const;

export const kaizokuManifest = defineProviderManifest({
  id: KAIZOKU_PROVIDER_ID,
  displayName: "Kaizoku",
  aliases: ["kaizoku.site", "itasha.live"],
  description: "Anime with Japanese and English audio and many subtitle languages",
  domain: "kaizoku.site",
  recommended: true,
  mediaKinds: ["anime"],
  catalogIdentity: "anilist",
  capabilities: ["source-resolve", "subtitle-resolve", "multi-source", "quality-ranked"],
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
      KAIZOKU_PROVIDER_ID,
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
    upstreamHosts: ["api.kaizoku.site"],
  },
});

// Read by the docs generator. The runtime picker uses knownIssue.
export const kaizokuDocumentation = {
  notes: [
    "One POST per episode, keyed by AniList id and sub or dub. The answer names one upstream server and an attempt id.",
    "Sending that attempt id back as `failed` returns the next server, so a dead stream moves on inside this source.",
    "Subtitle rows often carry no language. The file name inside the proxied address does (`eng_3.ass`), so it is read from there.",
  ],
} as const;
