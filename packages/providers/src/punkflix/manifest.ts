import { defineProviderManifest } from "@kunai/core";

export const PUNKFLIX_PROVIDER_ID = "punkflix" as const;

export const punkflixManifest = defineProviderManifest({
  id: PUNKFLIX_PROVIDER_ID,
  displayName: "PunkFlix",
  aliases: ["punkflix.net", "media.punkflix.net"],
  description: "Films and series in 1080p and 4K, many with more than one audio language",
  domain: "punkflix.net",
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
      PUNKFLIX_PROVIDER_ID,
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

// Read by the docs generator. The runtime picker uses knownIssue.
export const punkflixDocumentation = {
  notes: [
    "Unencrypted TMDB-addressed JSON API: GET punkflix.net/{movie|tv}/...json.",
    "Serves 720p-2160p fMP4 HLS on media.punkflix.net, frequently with multi-audio (hi/en, de/en) and WebVTT subtitles.",
    "Uses the VidCine web origin as Referer/Origin for HLS requests; segments carry fMP4 bytes with image/jpeg labels.",
    "Local HTTP only: no browser, credentials, or relay.",
  ],
} as const;
