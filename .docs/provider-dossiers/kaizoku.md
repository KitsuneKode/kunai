---
status: current
lastReviewed: "2026-12-24"
---

# Provider: Kaizoku

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Summary

- **Runtime class:** Direct HTTP JSON API by AniList ID (`POST https://api.kaizoku.site/api/streams/anime/sources/{anilistId}/resolve?sourceResponse=json` with `Origin`/`Referer: https://itasha.live/`).
- **Production module:** `packages/providers/src/kaizoku/`.
- **Independence:** `itasha.live` and `kaizoku.site` share this backend (one adapter only). It wraps Re:ANIME (`alias: "re"`, FlixCloud) and serves standard AES-128 HLS masters proxied via `oppai.raildock.dev` — completely independent of `anilight` (`satella`), `anizone` (`seiryuu.vid-cdn.xyz`), `anidap`/`hianime`/`kickassanime` (`krussdomi`/`dramahot`/`nexabloom`), and `miruro` (`icarus`/`fernecho`/`keeply`).
- **Limits & robots:** No CAPTCHA, Turnstile, proof-of-work, WASM decryptor, login, or paywall. `api.kaizoku.site/robots.txt` contains only Cloudflare's AI-crawler blocklist.

## Live verification (2026-12-24)

- **`providers:sweep kaizoku`:** `11/12` anime titles played via mpv, usually `5.5 s` (1 transient `read ECONNRESET` on Demon Slayer; Demon Slayer E19 resolved cleanly during probing).
- **DNS & transport note:** `api.kaizoku.site` is sinkholed on some ISP DNS resolvers (`49.44.79.236`), so metadata requests go through `context.fetch` (Kunai's DoH). `api.kaizoku.site` also occasionally resets TLS connections; the adapter retries transient resets/timeouts/5xx up to 2 extra times with short abortable backoff.
- **Streams & features:** Standard AES-128 HLS, up to 1080p, multi-audio `#EXT-X-MEDIA:TYPE=AUDIO` (`jpn` + `eng`, master kept whole), external soft subtitles (up to 20 tracks observed on AoT; `"Unknown"` language normalized to `undefined`), and `intro`/`outro` skip timings preserved in stream metadata.
- **Sub/dub honesty:** Requests the desired audio mode (`sub`/`dub`); if `dub` has no sources or the HLS master has audio renditions with no English track, falls back to `sub` and emits `audio:fallback`.
- **Resolve gate:** Probed through `verifyCandidateStream` using the candidate's exact headers (`Origin`/`Referer: https://itasha.live/`).

## Rejected sibling

- `reanime.cz`: same FlixCloud backend, but its embed HTML uses a WASM payload (`w_payload`) and `obfuscation_seed`. Keeping `kaizoku` only satisfies one adapter per independent backend.
