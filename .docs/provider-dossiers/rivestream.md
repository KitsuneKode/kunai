---
status: current
lastReviewed: "2026-12-29"
---

# Provider: Rivestream

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Local playback check (2026-12-29)

At `929465619` the 12-title series sweep decoded 10/12 and 11/12, with at
least five films and five episodes each time. Typical waits were 3.1 s and
3.4 s, with maxima of 26.0 s and 27.3 s. The Lives of Others timed out twice
and The Office once. All four extra titles decoded with plausible durations.
The Matrix and Inception used Citadel hosts, How I Met Your Mother S1E1
and The Sopranos S1E1 used Cyneva. The Matrix frame at 90 s matched
the other players. Count the overlap when estimating independent coverage.

## Mirror timeouts (2026-12-29)

After one valid scraper reply, even an empty list, a later scraper timeout
can be specific to a mirror. Continue within the caller's budget. A timeout
before any reply or an unscoped block still ends the walk. Try cinevo, lumen,
cynis and primetime before kaizo when available. Explicit pins still win.
The historical timings below do not measure this order.

## `nomis` left out (2026-12-29)

An independent run found `nomis` (Nomorflix, `lazurs.cfd`) answering apps with a notice that asks
viewers to register: a few 8 s segments, then one claiming 6896 s so the total reads 7200 s. Kunai no
longer asks `nomis`, and the shared stream check refuses any playlist padded this way. The 12/12
results below were measured with `nomis` still in the walk.

## Live sweep & server-order/discovery-cache fix (2026-12-29)

**Historical result — 12/12 on two sweeps (usually 5.1 s / 5.9 s, down from 10/12 at 9.1 s), 4/4 on non-sweep titles (3.1 s), `providers:check` 2.2 s.**

- Root causes of misses on The Lives of Others / Dark and 9.1 s typical wait:
  1. `kaizo` led the walk (2–3.5 s, empty on Dark and timing out on The Lives of Others, which triggered `shouldStopRivestreamWalk` before fast working mirrors `citadel` and `nomis` were tried).
  2. `fortress` and `kismet` sat near the front and timed out at 4–6 s.
  3. `/api/providers` discovery was only memoized in memory with a 3 s timeout, paying up to 1.7–3 s on cold starts (often resetting with `ECONNRESET`).
- Fix:
  - Reordered `RIVESTREAM_STATIC_PROVIDER_SERVICES` to lead with `citadel`, `nomis`, `kaizo`, `asiacloud`, promoted `citadel`/`nomis` ahead of `kaizo` on live discovery lists, and added `fortress`/`kismet` to `RIVESTREAM_DEMOTED_BACKENDS`.
  - Persisted discovered `/api/providers` lists in `context.cache` (`rivestream:providers`, 24 h TTL) and tightened `RIVESTREAM_DISCOVERY_TIMEOUT_MS` to `1_500` ms.
- Measured after fix:
  - Sweep #1 (12 titles): **12/12**, usually **5.1 s**.
  - Sweep #2 (12 titles): **12/12**, usually **5.9 s**.
  - Extra 4 titles (The Matrix, In the Mood for Love, Chernobyl S1E1, Better Call Saul S3E5): **4/4**, usually **3.1 s**.
  - `providers:check rivestream` (Fight Club, 30 frames): **plays** (**2.2 s**).

## Live five-title check (2026-12-22)

- `bun run providers:check rivestream`: **plays** (13.5 s).
- Five-title matrix (isolated profile, mpv 30-frame decode + 60 s frame inspection):
  - Dune: Part Two (2024): **played**, 9949 s, 1920×804 clean frame (`cdn2.ngcloud.app`, `resolveMs=9428`).
  - Casablanca (1942): failed — `primevids` hit `ECONNRESET`, then `kaizo` hit `RIVESTREAM_SOURCE_TIMEOUT_MS` (3.5 s), which intentionally stopped the walk.
  - Severance S02E01 (2025): **played**, 2934 s, 1920×804 clean frame (`cdn2.ngcloud.app`, `resolveMs=10352`).
  - Seinfeld S01E01 (1989): **played**, 1394 s, 1280×720 (`media.vumeto.live`, `resolveMs=16684`; 60 s frame landed on a black transition, retry hit `primevids` failure before re-capturing).
  - Parasite (2019, ko): **played**, 7909 s, 1920×800 clean frame (`cdn2.ngcloud.app`, `resolveMs=9760`).
- Independence note: Rivestream served `cdn2.ngcloud.app` on Dune: Part Two, Severance S02E01, and Parasite — overlapping VidRock's host on those three titles.

## Live capability audit (2026-12-22)

**Status: working on 2/3 fixtures after refreshing the static service list.**
When `/api/providers` discovery timed out at 1.5s or reset, the stale static
list started with retired `riven`, aborting all 3 resolves at 5.0s. Raising
`RIVESTREAM_DISCOVERY_TIMEOUT_MS` to 3s and updating
`RIVESTREAM_STATIC_PROVIDER_SERVICES` to the live 2026-12-22 roster led by
`kaizo`, `citadel`, and `vaultis` (omitting `horizon` 6s timeout and `faye`
bumper-only HLS) restored verified resolution:

- Fight Club (TMDB 550): resolved in 4.24s, HLS via `proxy.kaizoku.site`,
  resolve-gate verified.
- Breaking Bad S01E01 (TMDB 1396): resolved in 4.10s, HLS via
  `proxy.kaizoku.site`, resolve-gate verified.
- Dune: Part Two (TMDB 693134): timed out at 3.5s on `kaizo` due to
  intermittent scraper stalls/resets.
- Backend independence note: `vaultis` wraps `sbcdn7.hakunaymatata.com` (same
  CDN family as VidLink); `kaizo` serves `proxy.kaizoku.site` /
  `img1.hscow.com` (independent). `www.rivestream.app` HTML now returns a
  Cloudflare challenge, while `scrapper.rivestream.app` remains reachable.

## Live capability audit (2026-11-27)

**Status: working after the adapter repair in this audit; upstream coverage is
still brittle.** The pre-repair run resolved 0/4 fixtures. Two independent
defects were measured: `cors.corsflix.net` reset or hung while its embedded
direct target answered HTTP 200, and valid nested playlists named
`*.m3u8.png` were not recognized as variant URIs. After unwrapping that
observed wrapper, preserving its declared playback headers, and parsing the
variant URI by `#EXT-X-STREAM-INF` position:

- Fixture coverage: Inception, Fight Club, Breaking Bad S01E01, Dutton Ranch
  S01E01.
- Result: 4/4 resolves succeeded and 4/4 independently probed selected streams
  were reachable. Fight Club produced a real 3840x2160 decode frame.
- Inventory: the cycle selected the first working backend, `Riven`, so the
  audit does not claim a full backend inventory. Movies measured 2160p; both
  series episodes measured 1080p. The Riven master advertised separate audio
  renditions but no ISO language metadata that the adapter could surface, and
  no subtitle sidecars were measured.
- Resolve latency after repair was 2.09-4.56 s.
- Actual media dependency: `norway-canary.bigbang.cymru` direct HLS. The API
  dependency remains `scrapper.rivestream.app`; `cors.corsflix.net` is treated
  as metadata carrying the direct target, not as the media path.

## Summary

- **Media kinds:** Movies, TV Series.
- **Search support:** No in the production contract. The scraper backend has metadata endpoints, but the production adapter is TMDB-keyed and resolver-only.
- **Episode catalog support:** No in the production contract; season/episode coordinates come from the TMDB lane.
- **Stream resolve support:** Yes. Uses MurmurHash + a custom `cArray` salt to generate a `secretKey` for API authorization.
- **Language/audio/subtitle model:** Relies heavily on external service node names multiplexed with quality (e.g., `FlowCast (1080)`).
- **Server/source model:** Aggregator. Pulls from various underlying hosting providers.
- **Quality model:** Standard HLS and direct `.mp4`.
- **Thumbnail/poster support:** Yes. Backend fetch provides VTT/BIF files for the player seek-bar.
- **Known failure modes:** `cArray` salt rotation breaks the MurmurHash `secretKey` generation, resulting in 401 Unauthorized errors.
- **Demoted backends (2026-10-14):** `savannah`, `prometheus`, `quasar`, and `solstice` return no sources for titles other mirrors serve. (`primevids` answered 403 on 2026-10-14 and returned sources again on 2026-11-12, so it is no longer demoted.) They trail the service cycle as a last resort (`RIVESTREAM_DEMOTED_BACKENDS`) and are skipped by prefetch — the cycle stops at the first working mirror (e.g. citadel) without spending an attempt on them. Nothing is dropped: a recovered backend still resolves when everything ahead fails.

## User-Facing Capabilities

| Capability            | Supported | Evidence                                    | Notes                                                     |
| --------------------- | --------: | ------------------------------------------- | --------------------------------------------------------- |
| Search                |        no | not in production contract                  | TMDB lane owns search.                                    |
| Episode list          |        no | not in production contract                  | TMDB lane owns season/episode identity.                   |
| Server switch         |       yes | Multiple upstream nodes                     | "FlowCast", etc. User-visible.                            |
| Quality switch        |       yes | String merged in source                     | `FlowCast (1080)`. Engine must regex/split this.          |
| Audio language switch |       yes | HLS manifest                                | MPV relies on standard HLS `#EXT-X-MEDIA` tags.           |
| Soft subtitles        |       yes | Sidecar or HLS                              | Reliable.                                                 |
| Hardsubs              |     maybe | Upstream dependent                          | Varies wildly.                                            |
| Downloads             |       yes | `yt-dlp` with optional `ffprobe` validation | Standard processing when a direct media URL is available. |

## Provider Data Shapes

- **Search result fields:** JSON array of canonical metadata.
- **Episode fields:** Basic episode objects.
- **Stream candidate fields:** Extracted from secured API endpoints. Contains stream URLs and subtitle tracks.
- **Subtitle fields:** `url`, `language`.
- **Thumbnail/artwork fields:** VTT/BIF sidecar URLs.

## Flow

```mermaid
sequenceDiagram
  participant UI
  participant SearchIntent
  participant Provider
  participant ResolveService
  participant SourceInventory
  participant MPV

  UI->>SearchIntent: structured filters
  SearchIntent->>Provider: supported upstream filters
  Provider-->>UI: results + evidence
  UI->>ResolveService: selected title/episode/preferences
  ResolveService->>Provider: resolve stream
  Provider-->>SourceInventory: streams/subtitles/sources/quality
  SourceInventory-->>MPV: selected playable stream
```

## Edge Cases

- **Empty result:** Standard API handling.
- **Region/block:** Upstream API blocks.
- **Expired stream:** Tokenized stream URLs.
- **Slow response:** Upstream aggregator fetching can take 5+ seconds to resolve all sources.
- **Missing subtitle:** Normal fallback.
- **Hardsub-only:** Unpredictable based on upstream source.
- **Multi-server duplicate:** High probability. Aggregators often scrape the same underlying file hosts. Deduplication required.
- **Language encoded in server name:** Sometimes. E.g., `Server (Dub)`. Engine must parse and normalize.
- **Provider returns HTML in text:** WAF block.
- **Provider returns non-playable upcoming episode:** Usually omitted from the API payload entirely until aired.

## Recommended Contract Changes

- **Needed fields:** Regex parser rules to separate `serverLabel` from `quality` in merged strings.
- **Cache key dimensions:** `Rivestream_[MediaID]_[Episode]`.
- **Diagnostics events:** `HashGenerationFailed`, `API401Unauthorized`.
- **Tests to add:** Mock the MurmurHash + `cArray` logic to guarantee `secretKey` stability across Node versions.

## Header and rendition inventory recovery (2026-10-24)

HLS expansion uses the same request headers as the candidate gate and playback
handoff. Observed HLS masters retain subtitle renditions and audio languages;
separate-audio masters remain one Auto URL to preserve sound. Extensionless HLS
media keeps its observed protocol. A source switch promotes `preferredSourceId`
and resolves that source's own quality rows rather than relabeling the winning
source's URLs. Untried sources remain inventory candidates, not proven qualities.

Query-string headers are accepted only on the exact HTTPS
`proxy.valhallastream.com/m3u8` wrapper with no credentials or nondefault port.
The JSON declaration is capped at 8192 characters; only Referer, Origin and
User-Agent survive, with bounded values and no control bytes. Host, connection
and credential overrides are rejected; unrelated hosts cannot declare headers.
(Superseded 2026-11-27: `cors.corsflix.net/m3u8?url=` is now unwrapped to its
HTTPS target, and that host may declare the same bounded headers; see the live
audit section.) The normal stream target guard still checks all fetched
manifests, redirects and probe destinations.

A bounded isolated TMDB 550 movie resolve returned the 720/480 HLS source with
26 subtitles. The API also returned Vanguard's 4K HDR wrapper. A separate guarded
direct-target request returned HTTP 502, disproving an assumption that bypassing
the wrapper was a qualified fix on this host. Do not turn either refusal into
playability evidence. No decoded-frame playback qualification was performed.
