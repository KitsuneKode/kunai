import { defineProviderManifest } from "@kunai/core";

export const ANIZONE_PROVIDER_ID = "anizone" as const;

export const anizoneManifest = defineProviderManifest({
  id: ANIZONE_PROVIDER_ID,
  displayName: "AniZone",
  aliases: ["anizone.to"],
  description: "Anime with subtitles in several languages",
  domain: "anizone.to",
  recommended: true,
  mediaKinds: ["anime"],
  catalogIdentity: "provider-native",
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
      ANIZONE_PROVIDER_ID,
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
    upstreamHosts: ["anizone.to", "seiryuu.vid-cdn.xyz"],
  },
});

// Read by the docs generator. The runtime picker uses knownIssue.
export const anizoneDocumentation = {
  notes: [
    "2026-12-22: added as an independent self-hosted anime origin (CDN: seiryuu.vid-cdn.xyz). Plain HTTP GET with zero Cloudflare challenges, zero Turnstile, zero login, and zero client-side crypto.",
    "Search (`GET /anime?search=<query>`) embeds catalog items inside Alpine `items: JSON.parse('...')`. Episode pages (`GET /anime/<slug>/<ep>`) embed the player payload JSON with `src` (master.m3u8), `subtitles[]` (.srt), `chapter` (.vtt), `snapshot`, and `storyboard`.",
    "Streams are standard AES-128 HLS (`#EXT-X-KEY:METHOD=AES-128`), played natively by mpv. The master playlist is kept whole (never split into video-only rungs) because audio lives in `#EXT-X-MEDIA:TYPE=AUDIO` renditions (e.g. Dandadan carries ja/en/de/es-419/es/fr/it/pt-BR/th).",
    "Sub/dub availability is determined by inspecting the master playlist's real audio renditions; a dub request on a sub-only master emits `audio:fallback` rather than silently relabelling Japanese as English.",
  ],
} as const;
