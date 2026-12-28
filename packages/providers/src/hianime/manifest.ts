import { defineProviderManifest } from "@kunai/core";

export const HIANIME_PROVIDER_ID = "hianime" as const;

/** Which embed server Kunai resolves. ani-cli parity: only ZokoAnime is understood. */
export const HIANIME_SUPPORTED_SERVER = "ZokoAnime" as const;

export const hianimeManifest = defineProviderManifest({
  id: HIANIME_PROVIDER_ID,
  displayName: "HiAnime",
  aliases: ["hianime.fm", "hianime.at"],
  description: "Anime with subtitles or dubbed",
  domain: "hianime.fm",
  // The shipped anime-lane default — anidb.app answers 503 at the origin.
  recommended: true,
  mediaKinds: ["anime"],
  catalogIdentity: "provider-native",
  capabilities: [
    "search",
    "episode-list",
    "source-resolve",
    "subtitle-resolve",
    "multi-source",
    "quality-ranked",
  ],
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
      relaySafe: true,
      localOnly: false,
    },
  ],
  cachePolicy: {
    ttlClass: "stream-manifest",
    scope: "local",
    keyParts: [
      "provider",
      HIANIME_PROVIDER_ID,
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
  browserSafe: false,
  relaySafe: true,
  relayProfile: {
    // Fetched hosts only: hianime.at (search/catalog/servers), zokoanime.video
    // (embeds), aniwatchtv.uk (HLS ladder + subtitles — parent domain so CDN
    // host rotation stays relay-routed via suffix match). Megaplay/VidTube
    // embed hosts decode for the observed-servers trace but are never fetched
    // (ZokoAnime is the only resolved server), so they stay out.
    upstreamHosts: ["hianime.fm", "hianime.at", "zokoanime.video", "aniwatchtv.uk"],
  },
  // Keep long research notes in the docs. The picker uses knownIssue.
  ...(process.env.NODE_ENV === "production"
    ? {}
    : {
        notes: [
          "Reference ani-cli v5.1.6 (separate HLS audio remains in the master for mpv): /search, /api/theme/episode/list + servers, ZokoAnime embed window.__P base64(XOR(json, otaku-embed-v1)) → HLS master. Curl-path failures name the layer (no HTTP response vs HTTP NNN) per upstream #1902. Pin: scripts/parity-references.json.",
          "Only the ZokoAnime server is resolved — HD-1/Vidstream-2 answer 410 upstream and VidPlay-1 (vidtube.site) is a different JWPlayer-style page. Both are recorded as observed/unsupported, matching ani-cli.",
          "Sub = Japanese audio, dub = English audio, each with its own embed fetch. No audio fallback: a missing mode fails closed like AniDB.",
          "Each season is a separate provider-native slug; there is no in-provider season routing.",
          "Bun/fetch may meet Cloudflare where curl passes; the client falls back to curl/curl-impersonate like AniDB/Miruro.",
          "Relay-safe for metadata RPC (/rpc/hianime). Video always stays direct; the relay has no media route.",
        ],
      }),
});
