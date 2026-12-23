import { defineProviderManifest } from "@kunai/core";

export const KAIZOKU_PROVIDER_ID = "kaizoku" as const;

export const kaizokuManifest = defineProviderManifest({
  id: KAIZOKU_PROVIDER_ID,
  displayName: "Kaizoku",
  aliases: ["kaizoku.site", "itasha.live"],
  description:
    "Independent anime backend (Re:ANIME / FlixCloud proxy) — AES-128 HLS with multi-audio renditions, soft subtitles, and intro/outro timings",
  domain: "api.kaizoku.site",
  recommended: false,
  mediaKinds: ["anime"],
  catalogIdentity: "anilist",
  capabilities: ["source-resolve", "subtitle-resolve", "quality-ranked"],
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
    upstreamHosts: ["api.kaizoku.site", "oppai.raildock.dev"],
  },
  notes: [
    '2026-12-24: added as an independent anime backend serving Re:ANIME (`alias: "re"`, FlixCloud) streams over plain HTTPS via `POST /api/streams/anime/sources/{anilistId}/resolve?sourceResponse=json` with `Origin`/`Referer: https://itasha.live/`. `itasha.live` and `kaizoku.site` share this API; only one adapter is shipped.',
    "Streams are standard AES-128 HLS (`#EXT-X-KEY:METHOD=AES-128`) proxied via `oppai.raildock.dev`, keeping the master playlist whole so `#EXT-X-MEDIA:TYPE=AUDIO` renditions (`jpn`/`eng`) remain selectable in mpv alongside external subtitles and `intro`/`outro` skip timings.",
    "`api.kaizoku.site` may be DNS-sinkholed by some ISPs (Kunai's DoH resolves it) and occasionally resets TLS connections; the adapter retries transient connection resets/timeouts briefly before failing closed.",
    "No CAPTCHA, Turnstile, proof-of-work, WASM decryption, login, or paywall. `api.kaizoku.site/robots.txt` carries only Cloudflare's AI-crawler blocklist.",
  ],
});
