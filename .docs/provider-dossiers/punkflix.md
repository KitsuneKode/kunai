---
status: current
lastReviewed: "2026-12-24"
---

# PunkFlix dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

- Id: `punkflix`. Lane: films and series, by TMDB id.
- Adapter: `packages/providers/src/punkflix/direct.ts`. Tests: `packages/providers/test/punkflix-direct.test.ts`.

## Contract

Plain JSON with no login, challenge or key:

- `GET https://punkflix.net/movie/{tmdbId}.json`
- `GET https://punkflix.net/tv/{tmdbId}/{season}/{episode}.json`

The answer states the original's size, one HLS address on `media.punkflix.net`, the audio languages
and WebVTT subtitles. Playback needs the `player.vidcine.net` origin and referer. Segments are fMP4
labelled `image/jpeg`. A title it does not have answers 404.

## Live evidence, 2026-12-24

`bun run --cwd apps/cli providers:sweep punkflix`: 10 of 12 titles, usually 7.6 s. Casablanca and
The Office answered 404.
