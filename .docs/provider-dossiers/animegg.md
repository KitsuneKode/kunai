---
status: current
lastReviewed: "2026-12-29"
---

# Provider: AnimeGG

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Live verification (2026-12-29)

- **Site status:** `www.animegg.org` is still up and at the same domain (not dead or moved), but remains intermittently slow/flaky. Direct probe returned HTTP 200 in `4.03 s` (plain curl) and `1.86 s` (`curl_chrome151`).
- **`providers:sweep animegg` (two rounds):**
  - Round 1: **`11/12`**, median **`10.6 s`** (only miss: `Solo Leveling` ambiguous match; `Attack on Titan` passed via the `/series/` fallback).
  - Round 2: **`11/12`**, median **`10.1 s`** (only miss: `Solo Leveling`).
- **Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`):** **`0/4`** (3× 12 s timeout during resolve, `Your Name.` unmatched). No frame captured from the extra run because all 4 failed during that burst; both 12-title sweeps passed 11/12 with full 10-frame `mpv` decode.
- **Round 2 diagnosis (2026-12-29):**
  - `Your Name.` fails because AnimeGG search returns **two** rows with `Your Name.` in `altNames`: `kimi-no-na-wa` and `suntory-minami-alps-no-tennen-mizu` (a commercial), and search rows carry no movie/TV flag. `matchProviderCatalogTitle` must stay strict.
  - Direct search timing when healthy: JJK `0.68 s`, Steins;Gate `1.40 s`, Vinland Saga `0.94 s`, Your Name `0.81 s`.
  - Per-step resolve timing: JJK `resolve=4052ms` (3-hop redirect `658+805+784ms = 2247ms`), `mat=1ms`, `mpv=4394ms` (ttff `3588ms`); Steins;Gate `resolve=9302ms` (3-hop redirect `1168+793+899ms = 2860ms`, HTML ~6.4 s), `mat=0ms`, `mpv=6567ms` (ttff `5752ms`).
  - **Status: shaky / late fallback — does not count toward the solid total.** The 3× 12 s timeouts were upstream HTML/origin latency waves, not a code bug.

## Live latency measurement and fix (2026-12-25)

- **Baseline sweep (`providers:sweep animegg`):** `10/12`, median `13.4 s`.
  - Misses: `Attack on Titan` (HTTP 404 on `/attack-on-titan-episode-1` because `/series/attack-on-titan` links `/shingeki-no-kyojin-episode-1` through `-25`) and `Solo Leveling` (search returns both `ore-dake-level-up-na-ken` and `ore-dake-level-up-na-ken-korean-dub` with `Solo Leveling` in `altNames`).
- **Bun per-step timing (5 titles):** HTML fetches took `0.78–1.89 s`, while the resolve-gate `HEAD` probe followed 3 hops (`www.animegg.org/play/...` -> `vidcache.net:8161` -> `s*.vidcache.net:8166`) for `1.51–3.06 s` (56–74% of total resolve time).
- **A/B `mpv` load-time benchmark:**
  - `Naruto E1`: `/play` URL loaded in `9.37 s`; final `vidcache` URL loaded in `3.94 s` (`-5.4 s`).
  - `Cowboy Bebop E5`: `/play` URL loaded in `7.78 s`; final `vidcache` URL loaded in `4.01 s` (`-3.8 s`).
- **Changes made:**
  - `packages/providers/src/animegg/direct.ts` now follows `/play/` `3xx` redirects once (`HEAD`, `redirect: "manual"`, HTTPS-only, max 4 hops) before calling `selectVerifiedStream`, so `mpv` opens the final `s*.vidcache.net` host directly.
  - On HTTP 404 for `/${slug}-episode-${episode}`, `direct.ts` now fetches `/series/${slug}` and reads the matching `class="anm_det_pop"` link via `parseAnimeggEpisodePath` in `site.ts`.
- **Re-sweep caveat:** immediately after the benchmark, `www.animegg.org` entered an HTTP 502 / timeout wave (`3/12`, 8 × HTTP 502; subsequent 3-title probe timed out at 12 s), so the post-edit speedup and `Attack on Titan` fix are verified by unit tests (`packages/providers/test/animegg.test.ts`), not yet by a fresh green sweep.

## Live verification (2026-12-22)

- **Status: intermittent / slow origin.** 0/5 played in the 5-title matrix: Black Clover S2 E1, One Piece E1100, Your Name., and Frieren E1 dub all aborted during search (`~24.3 s`, 2 × 12 s attempts); Cowboy Bebop E1 hit the 12 s resolve timeout. Direct curl probes against `www.animegg.org/search/?q=One+Piece` confirmed it is not a UA block — responses ranged from `2.45 s` to `5.19 s` to `>8 s` timeout for both plain and Chrome 124 UAs.

## Live capability audit (2026-11-27)

**Status: partial.** Search and episode catalogs are healthy, but only one of
four stream cases resolved inside the audit budget.

- Fixture coverage: One Piece episode 1 and Dandadan episode 1, each in sub
  and dub.
- Search/catalog: provider search selected `One Piece` (`one-piece`, 1166
  episodes) and `Dandadan` (`dandadan`, 19 episodes).
- Result: Dandadan episode 1 sub resolved, probed reachable, and produced a
  real 1920x1080 decode frame. One Piece sub, One Piece dub, and Dandadan dub
  each exhausted the 12 s budget with `Provider did not return a stream
  within 12s`.
- Inventory on the working case: four direct quality rows (`360p`, `480p`,
  `720p`, `1080p`), Japanese audio, and no separate subtitle tracks.
- Working-case resolve latency was 6.18 s.
- Actual media dependency: the per-request `vidcache.net:8161` redirect target
  of `/play`; `www.animegg.org` only issues the 302. AnimeGG is independent of
  the Krussdomi/Dramahot CDNs used by the other working anime providers.

## Request Summary

Find the anime lane a second source that shares nothing with Miruro. On
2026-09-11 anidb.app was in maintenance, AniList's API was disabled, and
AllManga's stream API was behind Cloudflare — leaving Miruro as the only path,
and every one of its backends reachable only through `miruro.bz`.

AnimeGG is that second source. Miruro already reaches it as its `moo` server, so
the content is known-good; this adapter reaches it **directly**, which is the
part that survives a Miruro outage.

## Scope

- **Runtime class:** direct-http, four server-rendered HTML documents. No
  JavaScript step, no crypto, no signed catalog API, no Cloudflare challenge.
- **Module:** `packages/providers/src/animegg/` (`site.ts` parses, `direct.ts` is
  the contract).
- **Catalog identity:** provider-native slugs (`one-piece`, `death-note`).

## Known

Everything here was observed directly on 2026-09-11.

- `GET /search/?q=<query>` returns `<a href="/series/<slug>" class="mse">` blocks
  carrying poster, `<h2>` title, `Episodes: N`, `Alt Titles :`, `Status :`.
- `GET /series/<slug>` lists every episode as `/<slug>-episode-<n>`. One Piece:
  1161 links in a 575 KB document. Naruto: 220. Death Note: 37.
- `GET /<slug>-episode-<n>` carries a `#videos` tab list whose anchors hold
  `data-id` (embed id), `data-mirror` and `data-version` (`subbed` | `dubbed`).
  Naruto ep 1 exposes subbed `25881` and dubbed `25882`; Death Note ep 1 exposes
  `7455` / `7456`. Audio is therefore read from the site, never guessed.
- `GET /embed/<id>` carries `var videoSources = [{file, label, bk, isBk}]`.
  Labels seen: `480p`, `720p`, `1080p`. Some episodes list only `480p`.
- `file` is `/play/<id>/video.mp4?for=<token>`, which 302s to a per-request
  `vidcache.net:8161` URL. The `for` token and the redirect target both change
  per request.
- **The stream requires a referer.** With none, mpv writes no frame; with the
  episode page (or the embed page) as referer it plays. `animegg.org` itself 302s
  either way, so a status check on the `/play` URL cannot see this.
- The subbed version is **hard-subbed** — burned-in English, no separate track.
- No referer, cookie or impersonation is needed for the four HTML documents.

## Unknown

- Whether `for` tokens expire, and after how long. Both a fresh and a 25-minute
  old token still produced a 302, so the cap was not reached in testing.
- Whether the mirror list ever holds anything but `Animegg` — every tab seen so
  far is `data-mirror="Animegg"`.
- Whether the dubbed track is always English (assumed; `data-version` says only
  "dubbed").

## Trap: a probe cannot judge these streams

The `vidcache` host answers `{"error":"Invalid request (bad hand off)"}` with
**HTTP 500** to anything that is not its player — plain GET and ranged GET alike,
fresh URL or stale — while mpv plays the same URL and writes a frame. Any
reachability check over these URLs reports a false death. This is why Miruro's
own backend check excludes plain 500 and cross-host redirects
(`isMiruroBackendDownStatus`).

## Candidate Stream Inventory

One source per episode (the chosen mirror/version), with one stream per listed
quality. `bk` on each source is a backup but not a uniform one: a direct CDN URL
for One Piece, an `mp4upload.com` **embed page** for Naruto. It is parsed out and
ignored — treating them alike would hand mpv an HTML document. A future change
could use it behind one extractor that covers both.

## Subtitle Inventory

None. The subbed version burns them in, so the manifest advertises no
`subtitle-resolve` and streams carry `subtitleDelivery: "hardcoded"` with
`hardSubLanguage: "en"`.

## Sample Cases For Regression

| Case      | Slug          | Episode | Expectation                                               |
| --------- | ------------- | ------- | --------------------------------------------------------- |
| Sub       | `death-note`  | 5       | resolves, mpv writes a frame (verified: Light at the bus) |
| Dub       | `naruto`      | 2       | picks `data-version="dubbed"`, mpv exit 0                 |
| Search    | `one piece`   | —       | `one-piece` with `Episodes: 1161`                         |
| Bridge    | AniList title | —       | matched by name, slug stored on the title bridge          |
| Ambiguous | `"One"`       | —       | `not-found`, never the first search hit                   |

## Risks And Drift Watchlist

- The `#videos` tab attributes are the whole audio contract; renaming
  `data-version` would silently reduce the provider to whatever tab came first.
- `var videoSources` is matched by shape, not by a parser; a player swap breaks
  extraction and must surface as "no playable file", never as a wrong stream.
- The referer requirement is invisible to every check except a real player.

## Taking over a title found elsewhere

Most titles reaching AnimeGG come from Miruro or AniList and carry no AnimeGG
slug. `locateAnimeggShow` searches `/search/?q=` by name and accepts exactly one
row whose title or alt titles key the same (`matchProviderCatalogTitle` in
`packages/providers/src/shared/provider-title-match.ts`), then stores the slug
through `context.titleBridge` against the AniList id.

`title.id` is never read as a slug. AnimeGG slugs are plain kebab with no
discriminator, so AniList's `21` or another site's `death-note` would reach
`/series/<id>` and could play a same-named page. The search page exposes no
year, so the name match carries the whole decision — hence exact keys and the
uniqueness rule, not a fuzzy score.

Two catalog quirks the matcher handles, both found against the live site on
2026-09-12:

- **Alt titles use `;` as well as `,`.** Frieren's row is
  `葬送のフリーレン; Frieren: Beyond Journey's End`; a comma-only split left the
  English name glued to the Japanese one, out of reach.
- **Format suffixes.** "Jujutsu Kaisen (TV)" keys as "jujutsu kaisen". Only
  format words are dropped — `(2011)` still separates two shows.

Live result: Death Note, Naruto, One Piece, Frieren, Attack on Titan and
Jujutsu Kaisen all matched from AniList-shaped titles; Death Note ep 5 then
resolved end to end.

## Implementation Handoff Notes

Registered in `loadProductionProviderModules()` and first fallback after
HiAnime in the default anime order. The November 23 hosted sweep resolved four
streams from AnimeGG in 21.9 seconds, outside the 12-second default attempt
budget. AnimeGG stays first among fallbacks because it reaches its own catalog
directly and was the only fallback to resolve in that sweep. KickAssAnime and
Miruro refused access and AllManga's stream authorization was stale.
