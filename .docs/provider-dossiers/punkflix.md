---
status: current
lastReviewed: "2026-12-29"
---

# PunkFlix dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

- Id: `punkflix`. Lane: films and series, by TMDB id.
- Adapter: `packages/providers/src/punkflix/direct.ts`. Tests: `packages/providers/test/punkflix-direct.test.ts`.

## Wrong film despite passing playback checks (2026-12-29)

The 12-title sweep decoded 10/12 with a typical wait of 7.0 s. Casablanca
and The Office S5E14 returned HTTP 404. All four extra titles decoded, but
one was the wrong film.

The Matrix (1999) and The Matrix Reloaded (2003) returned distinct API
titles, years and HLS URLs. Both played for 8,297.76 s and the PNGs
captured at 90 s were byte-identical. The scene matched Movy’s Reloaded
frame. Movy’s original ran for 8,178.71 s and showed a different scene.
The metadata would pass an identity check. Keep this source behind
alternatives until the upstream mapping is corrected.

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
