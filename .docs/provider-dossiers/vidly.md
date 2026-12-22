---
status: current
lastReviewed: "2026-12-22"
---

# Vidly dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Identity and lane

- Config/provider id: `vidly`
- Lane: movies and series
- Origin: `https://vidly.pro`
- Production adapter: `packages/providers/src/vidly/direct.ts`
- Fixture suite: `packages/providers/test/vidly-direct.test.ts`

## Contract

Vidly is TMDB-addressed with no login or challenge:

1. `GET https://vidly.pro/movie/{tmdb}` or `/tv/{tmdb}/{season}/{episode}` returns SSR HTML containing a public `token` in the Next.js `__next_f` payload.
2. `GET https://vidly.pro/api/sources?kind={movie|tv}&provider={id}&t={token}&tmdb={tmdb}` (plus `s`/`e` for TV) returns a `v1.<base64url>` payload encrypted with a 12-byte nonce and an FNV-1a + sfc32 stream cipher (`VIDLY_DECRYPT_KEY`).

To preserve backend independence, the adapter queries only `flux`, `ember`, `citadel`, `zephyr`, and `nimbus`. It intentionally omits `orbit` (`api.rousav.tech`, shared with VidBolt) and `prism` (`hakunaymatata.com`, shared with VidLink).

Note on `robots.txt`: `vidly.pro/robots.txt` blocks AI crawlers and disallows `/movie/`, `/tv/`, `/anime/` for search indexing, with no anti-app notice on the site or API.

## Independence assessment

Measured final media hosts across the five queried lanes:

- `free.finepulfe.xyz` (`flux`, French + English dual audio, standard `.ts` segments)
- `proxy.streamrip.fun` (`ember` 1080p English 5.1, `citadel` 26+ soft VTT subs, `nimbus`)
- `lamina.streamrip.fun` (`zephyr` fMP4)

None overlap VidLink, VidRock, Rivestream, Movy, VidBolt, or FileSuN.

## Live evidence — 2026-12-22

- `bun run providers:check vidly`: **plays**, `14.1 s` total wait to first frame.
- Visually inspected Fight Club frame at 60s from `flux` (`1281x534`, 2.40:1 opening neural-zoom credits shot, 470,053 B).
- 5-title `mpv` playback check (`--start=60 --frames=1`):

| Title                  | Played | Duration | Resolution | Host                  | Subtitles | Audio   |
| ---------------------- | ------ | -------- | ---------- | --------------------- | --------- | ------- |
| Fight Club             | yes    | 8348 s   | 1280x720   | `free.finepulfe.xyz`  | 26        | `fr,en` |
| Inception              | yes    | 8888 s   | 1280x720   | `free.finepulfe.xyz`  | 1         | `fr,en` |
| The Matrix             | yes    | 8178 s   | 720p       | `proxy.streamrip.fun` | 0         | `hi`    |
| Breaking Bad S01E01    | yes    | 3500 s   | 1280x720   | `free.finepulfe.xyz`  | 1         | `fr,en` |
| Game of Thrones S01E01 | yes    | 3700 s   | 1280x720   | `free.finepulfe.xyz`  | 1         | `fr,en` |

`localOnly: true` / `relaySafe: false` until the relay allowlist is explicitly updated.
