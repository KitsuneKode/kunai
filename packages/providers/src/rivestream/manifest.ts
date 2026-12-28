import { defineProviderManifest } from "@kunai/core";

export const RIVESTREAM_PROVIDER_ID = "rivestream" as const;

export const rivestreamManifest = defineProviderManifest({
  id: RIVESTREAM_PROVIDER_ID,
  displayName: "Rivestream",
  description: "Films and series from several servers. Some titles are missing",
  domain: "rivestream.app",
  recommended: true,
  mediaKinds: ["movie", "series"],
  capabilities: ["source-resolve", "subtitle-resolve", "multi-source", "quality-ranked"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream", "resolve-subtitles", "health-check"],
      browserSafe: false,
      relaySafe: true,
      localOnly: false,
    },
  ],
  cachePolicy: {
    ttlClass: "stream-manifest",
    scope: "local",
    keyParts: [
      "provider",
      RIVESTREAM_PROVIDER_ID,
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
  relaySafe: true,
  relayProfile: {
    upstreamHosts: ["scrapper.rivestream.app", "www.rivestream.app"],
  },
});

// Read by the docs generator. The runtime picker uses knownIssue.
export const rivestreamDocumentation = {
  notes: [
    "Bypasses Playwright entirely by generating the 32-bit MurmurHash signature natively in Node.js.",
  ],
} as const;
