---
status: current
lastReviewed: "2026-12-30"
---

# Provider: Movy

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Playback follow-up (2026-12-30)

A second lane may start after 1.8 seconds. Concurrent lanes share a pending lookup within the same request. A shared refusal or rate limit stops the walk. The local sweep decoded six films and six TV episodes, with a median start of 6.3 seconds. Previous runs encountered rate limits.

## Local playback check (2026-12-29)

On the 12-title series sweep at `929465619`, 12/12 decoded in both rounds.
Typical first picture was 7.5 s in both rounds, with maxima of 8.8 s and
13.4 s. The Matrix, How I Met Your Mother S1E1, Inception and The Sopranos
S1E1 all decoded with plausible durations on the same goldenkite host.
The Matrix frame at 90 s matched the other players. The extra Sopranos
start took 23.2 s. This run used curl-impersonate. Without it, a synthetic
local request fell through to fetch, but live availability is unproven.

## Local requests and stream selection (2026-12-29)

Local API requests try curl-impersonate first. If it is missing or gives no
HTTP response, use the configured fetch transport. Relays keep their own
transport. An HTTP refusal ends that request.

The lane must verify the selected quality before returning it. A timeout
can move selection to another quality or lane without quarantining the host.
The probe budget still comes from the shared candidate budget. The final
result keeps the verified stream even if a higher quality timed out.
The historical numbers below predate this stricter selection.

## Live sweep & lane/transport fix (2026-12-29)

**Historical result — 12/12 on two sweeps (usually 6.8 s / 5.4 s, down from 8/12 at 18.7 s), 4/4 on non-sweep titles (8.5 s), `providers:check` 6.2 s.**

- Root causes of 4 misses and 18.7 s typical wait:
  1. `MOVY_LANES` led with `berlin` (`mbph.warmsquare.top`), which passes the HTTP resolve gate then stalls >12 s in `mpv` with 0 decoded frames (causing timeouts on Dune, Oppenheimer, and The Lives of Others).
  2. `dallas` (#3) is a retired HTTP 404 route (`Route GET:/dallas/sources not found`).
  3. `austin` and `delhi` return HTTP 500 `IMDB ID is required.` whenever `imdbId` is omitted.
  4. `movy/transport.ts` sent a doomed Bun `fetch` first on cold starts (waiting for Cloudflare 403) before switching to `curl-impersonate`.
- Fix:
  - Reordered `MOVY_LANES` to lead with fast, verified lanes (`boise`, `seattle`, `paris`, `portland`, `miami`, `cancun`, `phoenix`, `munich`, `austin`, `delhi`, `berlin`), dropped retired `dallas`, and moved stalling `berlin` last.
  - Skipped `austin` and `delhi` when `imdbId` is absent unless explicitly pinned.
  - Tightened `MOVY_CANDIDATE_TIMEOUT_MS` from 15 s to 7 s.
  - The sweeps below ran with the browser-imitating `curl` tried first. That transport change was initially left out and is now enabled for local requests.
- Measured after fix:
  - Sweep #1 (12 titles): **12/12**, usually **6.8 s**.
  - Sweep #2 (12 titles): **12/12**, usually **5.4 s**.
  - Extra 4 titles (The Matrix, In the Mood for Love, Chernobyl S1E1, Better Call Saul S3E5): **4/4**, usually **8.5 s**.
  - `providers:check movy` (Fight Club, 30 frames): **plays** (**6.2 s**).

## Live five-title check (2026-12-22)

**Status: strong — 4/5 played within the 12 s matrix pass, 5/5 playable on follow-up, independent media hosts.**

- `bun run providers:check movy`: **plays** (16.7 s).
- Five-title matrix (isolated profile, mpv 30-frame decode + 60 s frame inspection):
  - Dune: Part Two (2024): **played**, 9948 s, 1281×536 clean frame (`sun2.warmsquare.top`, `resolveMs=24233`).
  - Casablanca (1942): **played**, 6154 s, 986×720 clean frame (`sun2.warmsquare.top`, `resolveMs=7662`).
  - Severance S02E01 (2025): **played**, 2934 s, 1281×536 clean frame (`free.finepulfe.xyz`, `resolveMs=7160`).
  - Seinfeld S01E01 (1989): timed out at 12 s in the initial matrix pass; follow-up resolved in 23.2 s and **played** 32 frames (`1394 s`, 1920×1080, `moon.goldenkite.top`; 60 s frame was a black transition).
  - Parasite (2019, ko): **played**, 7948 s, 1920×1080 clean frame (`moon.goldenkite.top`, `resolveMs=6496`).
- All observed hosts (`sun2.warmsquare.top`, `free.finepulfe.xyz`, `moon.goldenkite.top`) are independent of VidLink (`sbcdn7.hakunaymatata.com`) and VidRock/Rivestream (`cdn2.ngcloud.app`).

## Live capability audit (2026-11-27)

**Status: working for movies and series from this network.** The earlier
Cloudflare seed failure was not the behavior measured in this audit.

- Fixture coverage: Inception, Fight Club, Breaking Bad S01E01, Dutton Ranch
  S01E01.
- Result: 4/4 resolves succeeded, 4/4 independently probed selected streams
  were reachable, and Inception produced a real 3840x2160 decode frame.
- Inventory: 15 source lanes offered per case, with the cycle selecting
  `Movy miami`; four quality rows per selected case (`480p`, `720p`, `1080p`,
  `2160p`). English sidecar subtitles appeared on Inception and Dutton Ranch
  only. No audio-language or HDR metadata was exposed on the selected streams.
- Maximum measured quality: 2160p. Resolve latency was 2.87-5.27 s.
- Actual media dependency: `moon.goldenkite.top`; metadata/seeding remains
  dependent on `api.wecollege.net`.

## Production status (2026-11-24)

The November 23 hosted sweep received HTTP 403 on the seed exchange, before
the adapter could query any stream lane. A November 24 anonymous request to
`api.wecollege.net/seed?mediaId=550` returned the same status with a
Cloudflare block page, while [Movy's public site](https://www.movy.sx/)
returned HTTP 200. No public replacement for the seed API was verified.
Movy stayed in the fallback order on that evidence. The 2026-11-27 audit above supersedes the ordering implication: Movy is currently the second movie/series provider, ahead of Rivestream, VidRock, and Videasy.

## Summary

- **Site:** `https://www.movy.sx/` — Next.js frontend.
- **Backend:** `api.wecollege.net` (Fastify), metadata DB at `db.wecollege.net/3`.
- **Media kinds:** Movies, TV series. Anime lane exists (`anikoto/sources-id`) but is unwired.
- **Search support:** No. Resolver-only — catalog identity comes from TMDB.
- **Stream resolve support:** Yes. Multi-lane aggregator: each named lane
  (`denver`, `atlanta`, `phoenix`, `portland`, `seattle`, `miami`, `boise`,
  `paris`, `cancun`, `austin`, `dallas`, `delhi`, `munich`, `orlando`, `tampa`,
  `berlin`) wraps a different upstream scraper (stillhaven, vidzy,
  Cloudflare-worker proxies, ridomovies, idlix, moflix, kinoger, …).
- **Server/source model:** 16 lanes surface as individual sources — server
  switching and cycle failover work per lane. Dead upstreams return per-lane
  HTTP 500s with the scraper name in the message
  (`"dallas: title not found on idlix"`).
- **Audio model:** Multi-language lanes (austin/delhi) return audio labels in
  the `quality` field (`"Hindi"`, `"English"`, `"Tamil"`) — mapped to
  `audioLanguages` so sub/dub-style switching works.
- **Quality model:** Labeled rows (`1080p`, `720p`, `360p`, `Auto`,
  `Auto HLS`, `Auto - Vidara`) plus HLS masters where applicable.
- **Subtitle model:** `subtitles` array in the lane payload (empty for most
  titles today).
- **Known failure modes:** dead upstream scrapers per lane (500s), seed TTL
  expiry (30 s, re-seeded on 401 once), lane coverage gaps for very new titles.

## STREAMCRYPTO wire protocol (enc=2)

```text
GET {api}/seed?mediaId={tmdbId}
  → { "seed": "<u32>.<b64>", "ttlMs": 30000 }

GET {api}/{lane}/sources?title={enc}&mediaType={movie|tv}&year={y}
    &totalSeasons={n}&seasonId={s}&episodeId={e}&tmdbId={tmdb}&imdbId={tt}
    &enc=2&seed={seed}
  → base64url ciphertext

decrypt: XOR keystream keyed by (seed, mediaId) → "mvm1" magic → UTF-8 JSON
  → { "sources": [{ "quality", "url", "type"? }], "subtitles": [...] }
```

The keystream is a custom 32-bit-word generator: seed-length parity picks
between an RC4-style 256-entry KSA s-box (odd) and a sparse 61-entry s-box
seeded by `fmix(FNV-1a(seed) ^ fmix(mediaId ^ 0x9e3779b9))` (even). Port lives
in `packages/providers/src/movy/streamcrypto.ts`; the module is dependency-free.

## Integration notes

- `resolve` gates on a numeric TMDB id; series needs season+episode
  (`seasonId`/`episodeId` params).
- Cycle candidates are built per lane via `buildMovyCycleCandidates` —
  `preferredSourceId` (`source:movy:{lane}`) promotes a lane; hedged/sequential
  cycling and source inventory come from `runProviderCycle` +
  `finalizeCycleSourceInventory`.
- Stream headers: `Referer: https://www.movy.sx/` — verified sufficient for
  stillhaven/vidzy/workers.dev hosts (mpv plays them as-is).
- Seed cache: module-level map, TTL from `ttlMs`, 5 s headroom, 64 entries.

## Verification (2026-09-21)

- `Resident Evil` (TMDB 1423191): 11/16 lanes returned sources; denver/atlanta/
  miami/phoenix/seattle/paris/austin/boise/delhi/portland/berlin alive.
- Real mp4 (stillhaven, 206 + `ftyp`), workers.dev proxied HLS, and
  multi-language lanes (austin: hi/en/ta) all probed live.
- `bun test test/movy-direct.test.ts`: fixture decrypt (real captured
  ciphertext), resolve, lane exhaustion, pinned-source cycle, candidate order —
  all green.

## HLS inventory recovery (2026-10-24)

Lane `sources` containing HLS are expanded through the shared bounded, guarded
manifest reader. Safely separable variants carry distinct real URLs, quality rows
and the same lane identity and headers through the normal candidate gate.
Masters requiring separate audio remain one Auto stream. Manifest audio languages
and subtitle renditions survive even when the lane's `subtitles` array is empty;
sidecar and manifest duplicates collapse by URL. Source switching still resolves
the requested lane; it does not advertise other lanes as already playable.

The research suggestion to query `subtitles.vidy.st/search` remains unverified.
Primary asset retrieval did not establish that endpoint or its alleged response
schema; no external subtitle host or search endpoint was added. The confirmed
missing seam is HLS manifest inventory, not proof that every title has subtitles.

An isolated, bounded October 24 TMDB 550 movie resolve returned a real
2160/1080/720/480 HLS ladder and zero subtitles through the unchanged resolve
gate. The deterministic encrypted-payload fixture separately proves recovery
of manifest-only subtitles and exact variant URLs. Neither is a decoded-frame
playback qualification, and no signed URLs or seeds are retained in reports.

## Mislabeled segment MIME recovery

The shared HLS probe accepts a `text/html` segment only when its bounded prefix
contains three MPEG-TS sync bytes at 188-byte packet boundaries. A single ASCII
`G`, an HTML error page, and an undersized body remain failures. The probe captures
only the required 1 KiB prefix and cancels the body even if Range is ignored; it
does not buffer full segments or bypass HTTP, redirect, DNS, or candidate gates.
Fixture coverage establishes this exception and bounded reading, not current live
Movy playback or support for every container mislabeled as HTML.

The HTML MIME exception also recognizes a complete, bounded fMP4 movie fragment
with `mfhd`, `traf`/`tfhd`, `tfdt` and `trun` boxes followed by a nonempty `mdat`
prefix. Declared child sizes and relative sample offsets must fit the captured
fragment; media payload may extend beyond it. A bare `ftyp` marker, malformed
boxes, missing decode time, and an incomplete `moof` do not qualify. Recognition
requests at most 64 KiB and captures that larger prefix only for HTML-labeled
responses. Ordinary segments retain the 1 KiB minimum/read; positive TS or fMP4
evidence can cancel an HTML-labeled read early. All reads cancel at their cap
even if the server ignores Range. Metadata beyond 64 KiB remains unsupported;
this does not claim full container conformance or remote frame decoding. A locally generated
HLS fMP4 fixture was separately decoded by ffmpeg and passed this MIME check.
The segment layout follows [W3C's ISO BMFF media-segment definition](https://www.w3.org/TR/mse-byte-stream-format-isobmff/#media-segments).
