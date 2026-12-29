---
status: current
lastReviewed: "2026-12-26"
---

# KOIanime dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

- **Provider ID:** `koianime`
- **Lane:** anime, by AniList id
- **Module:** `packages/providers/src/koianime/` (`manifest.ts`, `direct.ts`)
- **Tests:** `packages/providers/test/koianime-direct.test.ts`
- **Primary domain:** `https://koianime.lol`
- **External subtitles CDN:** `https://lostdreamland.cc` (`.ass` and `.srt`)
- **Upstream backend reported by `hd1`:** FlixCloud (`fetch9.flixcloud.cc`), **not** used by any of the 8 previously playing anime sources (`hianime`, `animegg`, `kickassanime`, `anilight`, `kaizoku`, `anizone`, `piratexplay`, `anidap`).

## Contract

Plain HTTP GET with no CAPTCHA, Turnstile, proof of work, or login on `koianime.lol`:

- `GET https://koianime.lol/api/koi/sources?provider=hd1&id={anilistId}&ep={episode}&type={sub|dub}`
- Returns `sources[]` (first non-iframe entry is a relative `/api/koi/proxy/m3u8?...` HLS master URL), `subtitles[]` (direct `https://lostdreamland.cc/subtitles/...` `.ass`/`.srt` files), and `skips` (intro/outro timestamps).
- `koianime.lol` serves standard `#EXTM3U` with `Origin: https://koianime.lol` and `Referer: https://koianime.lol/`.
- Masters carry dual audio (`jpn` + `eng`) at 1920x1080 on verified fixtures, so both sub and dub resolve cleanly.
- Other slots on KOIanime (`hd2`, `hd3`, `hd4`) are skipped: `hd2` returned empty sources, `hd3` returned HTTP 502, and `hd4` returned HTTP 501 (`unsupported_playback`: AnimeHeaven protected gate player).

## Transparency & terms notes

- `koianime.lol/robots.txt` returns the single-file SPA HTML (no `Disallow` rules).
- No `/terms` page exists; the SPA ships `/dmca`, `/about`, and `/privacy` with no anti-automation clauses.
- **Upstream note:** `hd1`'s response metadata (`raw.api`) reports that KOIanime itself resolves `animex.one` + `flixcloud.cc` (`fetch9.flixcloud.cc`). Direct fetches of `fetch9.flixcloud.cc` return an encrypted playlist body, while `koianime.lol` serves plain JSON and plain standard HLS `#EXTM3U`. Kunai talks only to `koianime.lol` and `lostdreamland.cc`.

## Live verification, 2026-12-29

- **Latency diagnosis:** `koianime.lol/api/koi/sources?provider=hd1` TTFB varied from `0.88 s` (`Attack on Titan`) to `3.94 s` (`Frieren`) to `5.81 s` (`One Piece E1000`), while proxied playlist/segment hops each took `0.53–0.95 s` (`master.m3u8` `0.53–0.90 s`, `video.m3u8` `0.95 s`, first segment `0.83 s`). The `all-0.log` result (`3/12`, `25.3 s`) was upstream latency/abort variance rather than a broken endpoint.
- **`providers:sweep koianime` (two rounds):**
  - Round 1: **`12/12`**, median **`10.3 s`**.
  - Round 2: **`12/12`**, median **`10.7 s`**.
- **Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`):** **`4/4`** (`11.6–23.6 s`).
- **Frame check:** `/var/tmp/kunai-anime-frames/koianime/00000001.png` (Jujutsu Kaisen E1) — crisp 1080p anime video, no watermark.
- **Per-step timing (one source alone, 2026-12-29):**
  - Frieren: `resolve=7862ms` (IPv6 master `1889ms` + IPv4 timeout `3391ms` + media `211ms` + seg `211ms`), `mat=527ms` (re-fetching master — `resolve-gate.ts` only caches verified playlist when `context.onStreamPace` is set), `mpv=3579ms` (ttff `2755ms`).
  - Jujutsu Kaisen: `resolve=4769ms` (master `188ms` + media `201ms` + seg `222ms`), `mat=366ms`, `mpv=8037ms` (ttff `7370ms`). Wait is mostly upstream proxy + `mpv` startup.

## Live verification, 2026-12-26

- **`bun run --cwd apps/cli providers:sweep koianime`** (isolated `KUNAI_CONFIG_DIR`, real `mpv` decode + full-length duration check on all 12 canonical anime titles):
  - **`12/12` played, median `8.4 s`** (resolve alone ~0.2–1.8 s).
  - Visually inspected decoded 1920x1080 PNG frame of Frieren ep 1 (`00000001.png`, 2.37 MB): crisp anime video, no watermark or placeholder.
- **Dual-audio check (`mpv`):** Frieren ep 1 sub (`exit=0`, 5.1 s total, `audio=[jpn,eng]`), Frieren ep 1 dub (`exit=0`, 4.2 s total, `audio=[jpn,eng]`), A Silent Voice (`exit=0`, 6.3 s, 7 subs), Cowboy Bebop ep 5 (`exit=0`, 9.1 s, 5 subs), One Piece ep 1000 (`exit=0`, 5.4 s, 3 subs), Mushi-Shi ep 1 (`exit=0`, 3.3 s, 2 subs).
- **Subtitles:** `lostdreamland.cc` returned HTTP 200 `text/x-ssa` (`[Script Info] Title: English (US)...`). Attack on Titan ep 1 exposes 18 tracks; Spy x Family ep 1 exposes 14; A Silent Voice exposes 7.
