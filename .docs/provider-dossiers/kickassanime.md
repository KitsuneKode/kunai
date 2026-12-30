---
status: current
lastReviewed: "2026-12-29"
---

# Provider: KickAssAnime

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Live verification & fixes (2026-12-29)

- **Colon-joined titles fixed:** Searching `"Demon Slayer: Kimetsu no Yaiba"` returned only the 2023–2025 movies/arcs, while `"Demon Slayer"` and `"Kimetsu no Yaiba"` return `demon-slayer-kimetsu-no-yaiba-f28b` with `title: "Kimetsu no Yaiba"` and `title_en: "Demon Slayer"` (2019). `locateKaaShow` now includes colon-split halves (still capped at 3 queries), and `matchKaaShow` accepts a 2-part colon-joined title only when both halves exactly match `{title, englishTitle}` with year agreement and a unique hit.
- **Episode-0 movies fixed:** Single-file movies (e.g. `a-silent-voice-3f3b`, `Your Name.`) are indexed as `episode_number: 0` with `pages[].eps: ["0"]`. `parseKaaEpisodePage` now accepts non-negative integer episode numbers/strings, and `resolve` maps episode 1 to `ep-0-<slug>` when the show's only listing entry is `0`.
- **Measured after fix (`providers:sweep kickassanime`, two passes + 4 extra titles):**
  - Pass 1: **`12/12`**, median **`10.7 s`** (baseline `10/12`, `9.3 s`).
  - Pass 2: **`12/12`**, median **`10.4 s`**.
  - Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`): **`4/4`** (`9.1–14.1 s`).
- **Per-step timing (one source alone, 2026-12-29):**
  - Frieren: `resolve=8906ms` (`master` 800ms + `media` 1646ms + `seg` 538ms + IPv4 aborted 139ms), `mat=1741ms` (re-fetching `master` 1034ms + `media` 523ms because `resolve-gate.ts` only calls `keepVerifiedPlaylist` when `context.onStreamPace` is set), `mpv=8716ms` (ttff `7867ms`).
  - Jujutsu Kaisen: `resolve=5878ms` (`master` 470ms + `media` 513ms + `seg` 514ms), `mat=1242ms` (`master` 511ms + `media` 545ms), `mpv=6966ms` (ttff `5961ms`).

## Live verification & fixes (2026-12-22)

- **Pagination bug fixed:** `/api/show/<slug>/episodes` treats `?ep=` as an _episode number_ and `?page=` as a _page number_. Passing `?ep=12` returned `current_page: 1` (episodes 1–100), breaking every episode above 100 (including One Piece E1100). Switched the page-lookup request to `?page=${pageNumber}`.
- **Sub audio selection fixed:** Cowboy Bebop's master lists `English` before `Japanese` with neither flagged `DEFAULT=YES`, so `selectKaaAudio` previously labelled a sub request as `en`. Now prefers `ja*` when no rendition is marked `DEFAULT`.
- **5-title matrix:** 5/5 played on `hls.krussdomi.com`: Black Clover S2 E1 (`10.1 s` resolve / `18.3 s` mpv, 1430 s, 1920x1080 PNG verified), One Piece E1100 (`8.8 s` / `13.4 s`, 1431 s), Cowboy Bebop E1 (`6.8 s` / `10.5 s`, 1483 s, `ja`), Your Name. (`7.8 s` / `14.5 s`, 6396 s), Frieren E1 dub (`10.5 s` / `32.0 s` with 40 s timeout, `30.4 s` TTFF, 1560 s, `en`). Note: `hls.krussdomi.com` startup is notably slower than AniLight, HiAnime, and Anidap.

## Live capability audit (2026-11-27)

**Status: mostly working, with one measured dub gap.**

- Fixture coverage: One Piece episode 1 and Dandadan episode 1, each in sub
  and dub.
- Search/catalog: provider search selected `One Piece` (`one-piece-0948`,
  1180 episodes) and `Dandadan` (`dandadan-da3b`, 12 episodes).
- Result: 3/4 resolves succeeded and all three selected streams probed
  reachable. One Piece episode 1 sub produced a real 1920x1080 decode frame.
  One Piece episode 1 dub failed with `KickAssAnime offered no playable server
  for one-piece-0948 1`; Dandadan dub did resolve.
- Inventory: one 1080p HLS stream per successful case. One Piece sub carried
  `en`, `id`, `th`, and `vi` subtitles; Dandadan carried 17 subtitle languages
  including `ar`, `de`, `en`, `es`, `fr`, `ja`, `ko`, `pt`, `zh`, and others.
  Audio metadata split `ja`/`en` correctly. No HDR metadata exposed.
- Resolve latency was 4.83-7.24 s.
- Actual media dependencies: `bl.krussdomi.com` (`CatStream`) and
  `hls.krussdomi.com` (`VidStreaming`).

## Production status (2026-11-24)

The November 23 hosted sweep reached the front door, then the catalog search
returned HTTP 403. Kunai reports access denied and offers another anime
provider. KickAssAnime follows HiAnime and AnimeGG in the automatic order and
remains selectable from networks where the provider accepts the request.

## Request Summary

Give the anime lane a source that can take over a title **Miruro found**, and
that ships subtitles as tracks rather than burned in. AnimeGG (added 2026-09-11)
is independent of Miruro but only plays what its own search found, and its subs
are hard-subbed; KickAssAnime closes both gaps.

## Scope

- **Runtime class:** direct-http. A JSON catalog API, one HTML player page, and
  one HLS master.
- **Module:** `packages/providers/src/kickassanime/` (`site.ts` parses,
  `direct.ts` is the contract).
- **Catalog identity:** provider-native slugs (`sousou-no-frieren-2d15`) —
  name plus a four-hex discriminator.

## Known

### Failure classification

Catalog and player-page HTTP failures retain the shared provider error class:
404 is non-retryable `not-found`, 401/403 are `blocked`, 429 is retryable
`rate-limited`, and retryable 5xx remain `provider-unavailable` (504 is
`timeout`). Invalid catalog JSON is non-retryable `parse-failed` and a transport
deadline is retryable `timeout`. An aborted caller signal produces `cancelled`;
an `AbortError` from a transport alone remains retryable. An HTTP response does
not trigger domain discovery. This applies to cross-catalog
title lookup, episode listing, and player-page resolution. Master readability
and the resolve gate still make separate decisions, as described below.

### Upstream observations

Observed directly on 2026-09-12 unless noted.

- `POST /api/fsearch` `{query, page}` → `{result[], maxPage}`. Rows carry
  `slug`, `title`, `title_en`, `year`, `type`, `locales`, `poster.hq`,
  `watch_uri`. `episode_count` is **0 even for finished shows** — it is not an
  episode count and is dropped. An announced show has `locales: []` and
  `watch_uri: null`; those rows are dropped too.
- `GET /api/show/<slug>/episodes?ep=<page>&lang=<locale>` →
  `{current_page, pages[], result[]}`. **`pages[].eps` lists the whole run on
  every page**, so one request gives every episode number; `result[]` holds only
  that page's rows, with a per-episode `slug`, `title` and `thumbnail.hq`.
- Locales: `ja-JP` is sub, `en-US` is dub. Both listings exist for Frieren, with
  **different episode slugs** (ep 1: `f897b3` vs `aa83b7`).
- `GET /api/show/<slug>/episode/ep-<n>-<epSlug>` → `{servers[], next_ep_slug, …}`.
  Servers seen: `CatStream` (HLS) and `BirdStream` (DASH); `VidStreaming` was the
  older name for the same cat-player lane and stays accepted.
- The CatStream page `https://krussdomi.com/cat-player/player?id=…` carries
  the stream as serialized **Astro island props** — `[0, value]` for a value,
  `[1, [...]]` for an array — holding `manifest` and every `subtitles[]` track.
  Nothing on the path is encrypted; the site's own JS is obfuscated but unused.
- Images: `/image/poster/<poster.hq>.webp` and
  `/image/thumbnail/<thumbnail.hq>.webp`, both 200 with no referer.

## The finding that shaped the adapter: one file, many dubs

The ja-JP and en-US listings for Frieren resolve to the **same** manifest id.
The master carries the dub as an audio rendition:

```
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="stereo",NAME="English",LANGUAGE="eng",…
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="stereo",NAME="Japanese",DEFAULT=YES,LANGUAGE="jpn",…
```

Nine tracks for that episode (jpn, eng, hin, tam, ger, spa, fra, ita, por). Two
consequences, both verified with mpv:

1. **The track is the player's choice, via `--alang`.** `--alang=en` selects
   `--aid=3 eng`; `--alang=orig` and `--alang=ja` both land on the DEFAULT jpn
   track. So the adapter reads the rendition group (`selectKaaAudio`) and only
   calls a stream a dub when an English rendition is really there.
2. **`--alang=dub` matched nothing and silently played Japanese.** Kunai's
   Tracks panel writes the _mode_ (`"sub"`/`"dub"`) into the language profile,
   and it reached mpv verbatim. Fixed in `toMpvLanguageToken` (dub → `en`,
   sub → `orig`), and `alang` is now also set per `loadfile` so a mid-session
   switch is not left on the spawn-time value. Every other provider serves sub
   and dub as separate URLs, which is why this never showed before.

The variant playlists are **video-only** — the audio is in the rendition group —
so the ladder is never expanded into per-quality URLs. mpv gets the master and
picks; `qualityRank` stays 0 rather than inventing a height.

## Trap: three hops, three different headers

| Hop                                        | Needs                             |
| ------------------------------------------ | --------------------------------- |
| `hls.krussdomi.com/manifest/…/master.m3u8` | `Referer: https://krussdomi.com/` |
| Segments (MPEG-TS served as `.jpg`)        | `Origin: https://krussdomi.com`   |
| `subst.krussdomi.com/….vtt`                | `Origin` — same as the segments   |

The referer alone is refused by the segment host, and it **rotates**
(`st1.advancedairesearchlab.xyz` on 2026-09-11, `st1.narutokun.xyz` on
2026-09-12), so it is never hardcoded — both headers are derived from the
player's own origin. The guarded subtitle downloader sends that Origin
header to the known caption CDN and hands mpv the resulting local WebVTT file.

`ffmpeg` fails on this master where mpv succeeds; it is not a reachability
signal, and no probe over these URLs should be trusted to judge the stream.

## Candidate Stream Inventory

One source per episode (CatStream, formerly listed as VidStreaming), one stream:
the master. Its `manifest` now arrives protocol-relative
(`//bl.krussdomi.com/…`) — the normalizer pins it to https; the older doubled
slash (`https:////bl.krussdomi.com`) form is still repaired the same way.
BirdStream's DASH is parsed but never chosen — its manifest 404'd for the title
tested.

**Single-server SPOF:** a VidStreaming outage has no second server today (also
recorded in `research.ts`, which is why this stays a dossier note rather than
a code change). Next lane candidate is BirdStream: enabling it is
`PLAYABLE_SERVERS` in `direct.ts` plus DASH handling, but only against a live
title whose BirdStream manifest answers 200 — enabling it blind would trade a
diagnosable `not-found` for mpv failures.

## Subtitle Inventory

External `.vtt` tracks, one per language, emitted as `SubtitleCandidate` with
`source: "provider"`. Frieren ep 1 exposes 8+ languages; the count varies per
episode (ep 5 exposed one). This is the only anime provider in the tree with
soft subs — Miruro's kiwi server and AnimeGG both burn them in.

## Sample Cases For Regression

| Case         | Slug                          | Episode | Expectation                                                  |
| ------------ | ----------------------------- | ------- | ------------------------------------------------------------ |
| Sub          | `sousou-no-frieren-2d15`      | 5       | `presentation: "sub"`, jpn rendition, mpv writes a frame     |
| Dub          | same                          | 5       | `presentation: "dub"`, `--aid=3 eng` selected                |
| Bridge       | AniList 154587 + title + year | 5       | matches the slug by name/year and stores it on `titleBridge` |
| Ambiguous    | title `"Frieren"`             | —       | `not-found`, never a guessed show                            |
| Late episode | `sousou-no-frieren-2d15`      | 3       | fetches listing page 2 for the slug                          |

Verified end to end on 2026-09-12: search 0.9 s, resolve ~2–6 s, 1920x1080 h264
frame written for both audio modes.

## Risks And Drift Watchlist

- **The domain rotates** (`kaa.to` → `kaa.mx` → `kickass-anime.ro` → `kaa.lt`).
  `kickass-anime.ro` still redirects to the current one and is asked when the
  current base stops answering _at connection level_ — an HTTP error is not a
  rotation signal, and an alias that answers without redirecting is not a new
  domain. The redirect is read by hand, not followed, and only an https
  `kaa.<tld>` or `kickass-anime.<tld>` target is accepted: the alias is an old
  domain that can lapse, and whoever bought it would otherwise choose the API
  base — and with it every stream URL handed to mpv.
- The Astro props are matched by shape. A player rewrite must surface as "no
  playable server", never as a wrong stream — `parseKaaPlayerPage` returns null
  rather than guessing.
- `episode_count: 0` may start being populated; the parser drops 0 today, which
  stays correct either way.
- The title bridge matches on name **and** year with exactly one hit. Loosening
  it would play the wrong season.

## Implementation Handoff Notes

Registered in `loadProductionProviderModules()`. Its title bridge can take
over titles found in other catalogs when the name and year match.
