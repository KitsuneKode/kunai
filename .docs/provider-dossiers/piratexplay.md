---
status: current
lastReviewed: "2026-12-24"
---

# Provider: PirateXPlay

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Summary

- **Runtime class:** Direct HTTP JSON search + HTML embed lookup + FirePlayer video POST (`piratexplay.cc` → `ravok.buzz` → `as-cdn27.top`).
- **Production module:** `packages/providers/src/piratexplay/`.
- **Independence:** its video hosts are not used by any other anime source here.
- **Limits & robots:** No CAPTCHA, Turnstile, proof-of-work, WASM decryptor, login, or paywall. `piratexplay.cc/robots.txt` only disallows `/admin/`; `ravok.buzz/robots.txt` contains only Cloudflare Content-Signals.

## Contract

- `GET https://piratexplay.cc/api/search.php/?keyword=<q>&page=1` returns TMDB-shaped series/movie slugs.
- Series episode pages live at `/episode/<slug>-<season>x<ep>/` (normalizing `-season-\d+-<id>` to the requested season first); movies live at `/movies/<slug>/`.
- A title is matched by the TMDB number at the end of its slug when we have one, else by exact name. A film is only taken for a film, or when its year matches, so `Cowboy Bebop` never plays the 2001 film.
- `POST https://ravok.buzz/player/index.php?data=<hash>&do=getVideo` returns an unencrypted `240p`–`1080p` HLS master (`#EXT-X-MEDIA:TYPE=AUDIO` with `jpn`, `eng`, `hin`, `tam`, `tel` on multi-audio titles).
- Embedded caption tracks in `ravok.buzz/video/<hash>` are decoded via a pure bounded base-62 Packer unpacker (no `eval`), and the first track is sniffed briefly so `.jpg`-masqueraded `WEBVTT` files report `format: "vtt"`.
- Master playlists are kept whole so all audio renditions stay selectable in mpv; `audio:fallback` is emitted when a dub request resolves a sub-only master.
- Signed `md5=`/`expires=` URLs are never logged or persisted to disk.
- All selected streams are probed via `verifyCandidateStream` using `Origin`/`Referer: https://ravok.buzz/`.

## Live verification (2026-12-24)

- **`providers:sweep piratexplay`:** `7/12` anime titles played via mpv, usually `8.9 s`:
  - Played (7): Frieren, Attack on Titan, Demon Slayer E19, Spy x Family, Death Note E25, Solo Leveling, A Silent Voice.
  - Missed (5): One Piece E1000 (TMDB season mapping: `one-piece-season-1-37854` only holds `1x1`–`1x61`; `1x1` has Ravok), Naruto E1 (intermittent HTTP 403 at `verifyCandidateStream` during sweep; direct trace returned 200/206 across all hops and resolved 1080p), Cowboy Bebop (search matched the 2001 movie slug), Fullmetal Alchemist: Brotherhood E30 (HTTP 200 page without Ravok embed — carries `rubystm`/`gdmirrorbot`), Mushi-Shi (not indexed).
- **Burst sensitivity note:** An earlier back-to-back sweep immediately after direct probing saw transient `HTTP 403` across all 8 Ravok hits; waiting briefly cleared it to `7/12`.
- **Streams & features:** Unencrypted `240p`–`1080p` HLS masters; multi-audio renditions observed live: `["ja","en","te","ta","hi"]` (Frieren, Naruto, Spy x Family, Death Note, Solo Leveling) and `["en","ja","hi"]` (Demon Slayer E19, A Silent Voice). Soft `WEBVTT` caption tracks (`.jpg`-masqueraded URLs sniffed on the first track) — 1–10 tracks depending on title.
- **Second sweep, exact matching:** `6/12`, usually `13.0 s`. Two of the six misses were short-lived `HTTP 403` answers (Attack on Titan, Spy x Family) and One Piece now counts as no match, because the site lists the anime and the live-action series under one name.
