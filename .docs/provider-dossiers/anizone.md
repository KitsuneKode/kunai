---
status: current
lastReviewed: "2026-12-29"
---

# AniZone Provider Dossier

> Agent-facing (L3). Never linked from published docs.

- **Provider ID:** `anizone`
- **Module:** `packages/providers/src/anizone/` (`manifest.ts`, `site.ts`, `direct.ts`)
- **Primary domain:** `https://anizone.to`
- **Media CDN:** `https://seiryuu.vid-cdn.xyz` (independent of all other Kunai providers)
- **Access:** Plain HTTP GET — zero Cloudflare challenge, zero Turnstile, zero login, zero client-side crypto.

## Endpoints

1. **Search:** `GET https://anizone.to/anime?search=<query>`
   - Returns HTML containing Alpine `items: JSON.parse('...')` with `slug`, `main_title`, `title_list`, `type`, `start_year`, `episode_count`, and `cover`.
2. **Episode list:** `GET https://anizone.to/anime/<slug>`
   - Embeds the first 24 episodes (`slug`, `title_list`) in `JSON.parse('...')`. Long-running series extend up to `episode_count` (verified One Piece ep 500 returns HTTP 200 directly).
3. **Episode stream:** `GET https://anizone.to/anime/<slug>/<ep>`
   - Embeds player `JSON.parse('...')` with `src` (`master.m3u8`), `subtitles[]` (`.srt`), `chapter` (`.vtt`), `snapshot`, and `storyboard`.
4. **Media:** Standard AES-128 HLS (`#EXT-X-KEY:METHOD=AES-128`) requiring `Referer: https://anizone.to/` and `Origin: https://anizone.to`. The master playlist is kept whole so `mpv` selects both video resolution and audio language rendition.

## Live Verification & Fixes (2026-12-29)

- **Root cause:** `anizone.to` intermittently drops TLS/HTTP connections with `read ECONNRESET` (baseline `9/12`, `6.2 s`: Naruto and Mushi-Shi reset, A Silent Voice unmatched).
- **Fix:** `fetchHtml` in `packages/providers/src/anizone/direct.ts` retries HTML GET requests once on `ECONNRESET` / `socket hang up` (never on HTTP errors or aborted signals).
- **Measured after fix (`providers:sweep anizone`, two passes + 4 extra titles):**
  - Pass 1: **`10/12`**, median **`5.9 s`** (Mushi-Shi and A Silent Voice unmatched).
  - Pass 2: **`10/12`**, median **`5.5 s`** (Mushi-Shi and A Silent Voice unmatched).
  - Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`): **`4/4`** (`3.4–7.0 s`).
- **Round 2 re-sweep (`61371cd35`):** **`10/12`**, median **`9.4 s`** (`Mushi-Shi` and `A Silent Voice` unmatched).

## Live Verification & Fixes (2026-12-22)

- **Root causes found:**
  1. AniZone stores apostrophes as ASCII backticks (e.g. ``Frieren: Beyond Journey`s End``), and `/anime?search=` returns `[]` for ASCII apostrophe queries.
  2. `locateAnizoneShow` only searched `title.title`, never retrying `title.aliases` or a colon prefix (`"Frieren"` for `"Frieren: Beyond Journey's End"`). The CLI now forwards a title's other names (`titleToCoreIdentity`), which is what lets a season listed under a different spelling match.
- **Fix:** Normalized word-internal backticks to `'` in `site.ts` and updated `locateAnizoneShow` to try up to 3 distinct queries (`title.title`, `title.aliases`, and colon prefix when `>= 3` chars), keeping strict `matchProviderCatalogTitle` matching.
- **5-title matrix:** 4/5 played on `seiryuu.vid-cdn.xyz`: One Piece E1100 (`6.7 s` resolve / `6.2 s` mpv, 1431 s, 1920x1080 PNG verified), Cowboy Bebop E1 (`3.2 s` / `17.7 s`, 1483 s), Your Name. (`2.7 s` / `6.0 s`, 6388 s), Frieren E1 dub (`6.6 s` / `13.0 s`, 1560 s, `en`). Black Clover S2 E1 missed because the CLI did not forward aliases at the time of the run; searching `"Black Clover 2nd Season"` directly returns `pplul9jk`.

## Live Measurement (2026-12-22)

- **One Piece ep 1 (`uyyyn4kf`, 1184 eps):** search 1.2s, episodes 1.7s, sub 3.8s (480p HLS, `ja` audio, 4 softsubs), dub 3.5s (480p HLS, `en` audio, 4 softsubs). Key HTTP 200 (16 B), segment HTTP 206 (`video/mp2t`, 65,536 B).
- **Dandadan ep 1 (`47tr68c3`, 12 eps):** search 0.6s, episodes 2.1s, sub 2.9s (1080p HLS, `ja` audio, 18 sub langs / 32 tracks), dub 2.3s (1080p HLS, `en` audio, 18 sub langs / 32 tracks). Master carries 9 audio renditions (`ja`, `en`, `de`, `es-419`, `es`, `fr`, `it`, `pt-BR`, `th`).
- **mpv decode (`--vo=null --ao=null --frames=30 --start=10`):** exit 0, A-V sync `0.000`.
