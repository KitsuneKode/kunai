import { defineProviderManifest } from "@kunai/core";

export const PIRATEXPLAY_PROVIDER_ID = "piratexplay" as const;

export const piratexplayManifest = defineProviderManifest({
  id: PIRATEXPLAY_PROVIDER_ID,
  displayName: "PirateXPlay",
  aliases: ["piratexplay.cc", "ravok.buzz"],
  description:
    "Independent anime source via PirateXPlay + Ravok — unencrypted 1080p multi-audio HLS (Japanese, English, Hindi, Tamil, Telugu) with soft subtitles",
  domain: "piratexplay.cc",
  recommended: false,
  mediaKinds: ["anime"],
  catalogIdentity: "provider-native",
  capabilities: ["search", "source-resolve", "subtitle-resolve", "quality-ranked"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["search", "resolve-stream", "resolve-subtitles", "health-check"],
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
      PIRATEXPLAY_PROVIDER_ID,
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
    upstreamHosts: ["piratexplay.cc", "ravok.buzz", "as-cdn27.top"],
  },
  notes: [
    "2026-12-24: added as an independent anime backend combining PirateXPlay's JSON search API (`GET /api/search.php/?keyword=<q>&page=1`) with Ravok's FirePlayer video endpoint (`POST https://ravok.buzz/player/index.php?data=<hash>&do=getVideo`).",
    "Streams are unencrypted adaptive HLS masters (`240p`–`1080p`) hosted on `as-cdn27.top` / `ravok.buzz`, kept whole so multi-audio `#EXT-X-MEDIA:TYPE=AUDIO` renditions (`jpn`, `eng`, `hin`, `tam`, `tel`) stay selectable in mpv.",
    "Caption tracks are parsed from Ravok's embedded Packer config using a pure bounded dictionary unpacker (zero `eval`).",
    "No CAPTCHA, Turnstile, proof-of-work, WASM decryptor, login, or paywall. `piratexplay.cc/robots.txt` only disallows `/admin/`; `ravok.buzz/robots.txt` carries only Cloudflare Content-Signals.",
    "Subtitles and audio availability are checked truthfully against the live HLS master; a dub request on a sub-only master emits `audio:fallback`.",
  ],
});
