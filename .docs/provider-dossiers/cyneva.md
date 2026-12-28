---
status: current
lastReviewed: "2026-12-26"
---

# Cyneva

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Scope and network contract

[FMHY](https://fmhy.net/video) lists Cyneva as a film and TV aggregator.
The adapter requests JSON from the Cyneva API using a TMDB movie ID or a TV ID with season and episode.
It checks the returned media coordinates, keeps only same-origin HLS proxy paths and uses the site origin, referer and user agent.
The API supplies signed playback and caption paths. Keep them out of diagnostics and fixtures.
Only direct HTTP is enabled. No login, browser player or relay is required.

## Inventory and fallback

The service groups sources by upstream and includes quality, audio languages and a separate subtitle list.
The resolver attaches title captions to the stream that passes verification. It skips two routes with prior
player failures, documented in the [film intake](./2026-12-26-film-source-intake.md).
Some results use VidRock. This source does not guarantee an independent video host.

## Evidence and limits

On December 26, Dune passed the 30-frame mpv check. Oppenheimer, Breaking Bad S1E1 and
Severance S2E1 passed the 10-frame sweep. This sample does not establish long-play throughput,
subtitle sync or coverage across the catalog. Recheck with the CLI package scripts
`providers:check cyneva` and `providers:sweep cyneva`. Synthetic regression cases in
`packages/providers/test/directory-sources.test.ts` cover wrong episodes, foreign hosts,
denied segments, server replacement and subtitles.
