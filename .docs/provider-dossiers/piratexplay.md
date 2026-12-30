---
status: current
lastReviewed: "2026-12-30"
---

# Provider: PirateXPlay

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Playback follow-up (2026-12-30)

Episodes without a Ravok embed may offer a direct VidMoly HLS playlist. Check the origin and episode path on each redirect, then verify the selected stream. The local sweep decoded 9 of 12 titles, including Fullmetal Alchemist Brotherhood episode 30. Ravok is shared with Anime Salt and AnimeLok.

## Summary

- **Runtime class:** Direct HTTP JSON search + HTML embed lookup + FirePlayer video POST (`piratexplay.cc` → `ravok.buzz` → `as-cdn27.top`).
- **Production module:** `packages/providers/src/piratexplay/`.
- **Independence:** the catalog is separate but some video hosts are shared.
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

## Live verification (2026-12-29)

- **Shared HTTP 403 root cause fixed:** Ravok signs HLS `md5=` URLs to the client IP family that called `POST /player/index.php?do=getVideo` (IPv6 on dual-stack Linux). `fetchProbeTarget` in `packages/core/src/stream-target-guard.ts` forced IPv4 first and stopped on nginx's 403. Retrying the alternate vetted IP family once on HTTP 403 (and remembering only non-403 answers) eliminated every 403 on all three Ravok sources.
- **Measured after fix (`providers:sweep piratexplay`, two passes + 4 extra titles):**
  - Pass 1: **`8/12`**, median **`8.3 s`** (baseline `0/12`, 8× HTTP 403).
  - Pass 2: **`8/12`**, median **`6.7 s`** (0× HTTP 403; remaining 4 are One Piece ambiguous name, Cowboy Bebop movie-only, FMA:B 1x30 no Ravok embed, Mushi-Shi missing).
  - Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`): **`3/4`** (`7.6–9.9 s`; Steins;Gate unmatched).
