---
status: current
lastReviewed: "2026-12-30"
---

# Cyneva

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Live sweep & decoy-segment fix (2026-12-29)

**Status: qualified — 11/12 on two sweeps (usually 5.9 s / 7.1 s), 4/4 on non-sweep titles (7.9 s), `providers:check` 4.4 s.**

- Root cause of 5 misses (Casablanca, The Lives of Others 1-frame EOF; Breaking Bad `webp`; Game of Thrones `png`; Dark decoy): Cyneva's `vidrock` 1080p proxy rows point at `planetaryodyssey.xyz` APNG/WebP-wrapped TS segments, which previously passed the resolve gate's offset-tolerant TS check and failed inside `mpv`, while clean TS siblings (`vedge.cursed.st`) sat immediately below them.
- Fix: rejecting image-magic-prefixed segments in `packages/providers/src/shared/stream-reachability.ts` plus bumping `maxGateProbes` from `4` to `6` in `packages/providers/src/cyneva/direct.ts` allows Cyneva to walk past decoy/502 rows to working siblings.
- Measured after fix:
  - Sweep #1 (12 titles): **11/12**, usually **5.9 s** (only miss: Dark S3E8, stream probe inconclusive).
  - Sweep #2 (12 titles): **11/12**, usually **7.1 s** (only miss: Dark S3E8, stream probe inconclusive).
  - Extra 4 titles (The Matrix, In the Mood for Love, Chernobyl S1E1, Better Call Saul S3E5): **4/4**, usually **7.9 s**.
  - `providers:check cyneva` (Fight Club, 30 frames): **plays** (**4.4 s**).

## Scope and network contract

[FMHY](https://fmhy.net/video) lists Cyneva as a film and TV aggregator.
The adapter requests JSON from the Cyneva API using a TMDB movie ID or a TV ID with season and episode.
It checks the returned media coordinates and sends site headers only to signed same-origin proxy paths. Direct HTTPS playlists receive only the user agent and go through the guarded media probe. Complete playlists shorter than 30 seconds are refused before the first segment.
The API supplies signed playback and caption paths. Keep them out of diagnostics and fixtures.
Only direct HTTP is enabled. No login, browser player or relay is required.

## Inventory and fallback

The service groups sources by upstream and includes quality, audio languages and a separate subtitle list.
The resolver attaches title captions to the stream that passes verification. It skips Peachify and allows CineJoy Ultra as a lower-ranked fallback with the same media checks. Language-matching sources keep priority unless the user pins a source or quality.
Some results use VidRock. This source does not guarantee an independent video host.

## Evidence and limits

On December 26, Dune passed the 30-frame mpv check. Oppenheimer, Breaking Bad S1E1 and
Severance S2E1 passed the 10-frame sweep. This sample does not establish long-play throughput,
subtitle sync or coverage across the catalog. Recheck with the CLI package scripts
`providers:check cyneva` and `providers:sweep cyneva`. Synthetic regression cases in
`packages/providers/test/directory-sources.test.ts` cover wrong episodes, foreign hosts,
denied segments, server replacement and subtitles.
