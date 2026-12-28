---
status: current
lastReviewed: "2026-12-26"
---

# iMovies dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

- Id: `imovies`. Lane: films and series, by TMDB id.
- Adapter: `packages/providers/src/imovies/direct.ts`. Tests: `packages/providers/test/imovies-direct.test.ts`.
- Origin: `https://imovies.st`.

## Contract

Plain JSON with no login, challenge, or key:

- `GET https://imovies.st/api/stream/movie/{tmdbId}`
- `GET https://imovies.st/api/stream/tv/{tmdbId}/{season}/{episode}`

The response lists `sources[]`. Only `type: "hls"` rows are kept (iframe embed rows are skipped):

- **Prime (`server-direct-prime`)**: resolved with one extra `GET https://imovies.st/api{resolvePath}` to obtain a signed HLS master on `media2.thugtv.st` (up to **4K 3840x2160**, `RESOLUTION=3840x2160`, `BANDWIDTH=16178584`).
- **MovieBox (`server-direct-moviebox`)**: proxied through `thuktv-stream-proxy.thugtvcc.workers.dev` (returned Cloudflare HTTP 429 during the 2026-12-26 sweep; skipped when URL is empty).
- **Citadel (`server-direct-castle`)**: 720p HLS on `img1.hscow.com` / `img1.fcxmb.com` (shared CDN family with `cineruv` VidZee v6).

`Prime` is prioritized first ahead of `MovieBox` and `Citadel`. When `Prime` answers `upstream_error` (`"Prime is busy right now; try again shortly"`), the resolver falls through to the direct HLS siblings.

`robots.txt` sets `User-agent: *` with `Allow: /` and `Content-Signal: search=yes,ai-train=no,use=reference`, followed only by Cloudflare's managed AI-crawler disallows (no `Disallow` on `/api/`, `/movie/`, or `/tv/`). The homepage lists no legal/terms links, and `/tos`, `/terms`, `/terms-of-service`, `/privacy`, `/dmca`, and `/legal` all return 404.

## Independence assessment

- `media2.thugtv.st` (Prime) is **not** used by any of the 8 existing film providers. It answered **4 of 12** titles during the 2026-12-26 probe (`Dune`, `Parasite`, `Spirited Away`, `Severance S2E1`) and covered 2 titles that `Citadel` missed (`Spirited Away`, `Severance S2E1`).
- `thuktv-stream-proxy.thugtvcc.workers.dev` (MovieBox) is also distinct, but returned Cloudflare HTTP 429 during the sweep.
- `img1.hscow.com` / `img1.fcxmb.com` (Citadel) overlaps `cineruv` (VidZee v6).

Because `Prime` alone answered 4 of 12, `imovies` reaches **9 of 12** only with the `Citadel` fallback included. It does not by itself satisfy a 9/12 fully independent backend.

## Live evidence, 2026-12-26

- Visual frame check: `mpv --vo=image --start=120 --frames=1` decoded a real 4K frame of _Dune (2021)_ from `media2.thugtv.st` (6,000,201 B PNG, total playlist duration **9,325 s** / 155.4 min).
- Official sweep (`bun run --cwd apps/cli providers:sweep imovies` with isolated `KUNAI_CONFIG_DIR`): **9 of 12, usually 4.4 s**.
  - Played (9): Dune, Oppenheimer, Parasite, Spirited Away, Breaking Bad S01E01, Game of Thrones S08E03, Severance S02E01, Money Heist S01E01, Dark S03E08.
  - Missed (3): Casablanca, The Lives of Others, The Office S05E14 (`iMovies returned no playable streams`).

`localOnly: true` / `relaySafe: false` until the relay allowlist is explicitly updated.
