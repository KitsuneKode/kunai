import { defineProviderManifest } from "@kunai/core";

export const MIRURO_PROVIDER_ID = "miruro" as const;

/**
 * The one Miruro server order. Discovery ranking, fallback construction when the
 * pipe returns no provider map, and the known-catalog placeholder rows all read
 * this list.
 *
 * `pewe` (AniDB HLS) and `moo` (AnimeGG MP4) are fast and reliable (~300-500ms),
 * followed by `bee` (Anikoto) and `ally` (AllManga). Stalling/444-returning
 * servers (`kiwi`, `hop`) go to the end so they do not block faster candidates.
 */
export const MIRURO_SERVER_TRY_ORDER = [
  "pewe",
  "moo",
  "bee",
  "ally",
  "bonk",
  "dune",
  "ANIMEKAI",
  "ANIMEZ",
  "ZORO",
  "kiwi",
  "hop",
] as const;

export const miruroManifest = defineProviderManifest({
  id: MIRURO_PROVIDER_ID,
  displayName: "Miruro",
  description:
    "Primary anime source — sub and dub from many backends behind one AniList-keyed pipe",
  domain: "www.miruro.bz",
  recommended: true,
  mediaKinds: ["anime"],
  catalogIdentity: "anilist",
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
      MIRURO_PROVIDER_ID,
      "media-kind",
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
    upstreamHosts: [
      "www.miruro.bz",
      "www.miruro.cx",
      "www.miruro.ru",
      "www.miruro.to",
      "www.miruro.tv",
      // Mirror discovery reads this; it is metadata about hosts, never media.
      "status.miruro.com",
    ],
  },
  notes: [
    "2026-12-24: migrated live runtime from retired /api/secure/pipe (HTTP 404) to /api/v1/anime... (XOR('miruro/catalog') + gzip octet-stream or JSON, fetched with same-origin CORS headers and curl --http2 fallback when Bun hits Cloudflare 403).",
    "v1 play responses expose ssub/sub/dub tracks across icarus (drift-72.fernecho.top, cove.reefwintercloud.top, vault-*.keeply.top — multi-audio HLS with 30+ soft subtitles), anikoto (fetch1.nexabloom.top, ncdn.imgnex.top, 0arx3.crystaldrift.world), and kickassanime (hls.krussdomi.com).",
    "icarus masters carry inline #EXT-X-MEDIA:TYPE=AUDIO renditions, so multi-audio masters stay intact for mpv rather than being split into video-only rungs.",
    "Subtitle ISO normalization reads the leading language name from `label` before `language`, because icarus emits truncated 2-letter prefixes (`in`=id, `fi`=tl/Filipino, `po`=pt, `ge`=de, `ch`=zh, `ma`=ms).",
    "status.miruro.com is Uptime Kuma with public JSON (/api/status-page/miruro plus /api/status-page/heartbeat/miruro); it names live mirrors (incl. miruro.cx) and only demotes a mirror it calls down.",
    "Every accepted candidate is probed with verifyCandidateStream using the server's own headers before resolve reports success.",
  ],
});
