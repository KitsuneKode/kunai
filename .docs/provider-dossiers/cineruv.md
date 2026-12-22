---
status: current
lastReviewed: "2026-12-22"
---

# Cineruv dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Identity and lane

- Config/provider id: `cineruv`
- Lane: movies and series
- API origin: `https://api.cineruv.website/api`
- Production adapter: `packages/providers/src/cineruv/direct.ts`
- Fixture suite: `packages/providers/test/cineruv-direct.test.ts`

## Contract

Cineruv is TMDB-addressed and returns unencrypted JSON with no login, challenge, or crypto:

- `GET /api/stream?tmdbId={tmdb}&type=movie&title={title}&year={year}`
- `GET /api/stream?tmdbId={tmdb}&type=tv&title={title}&year={year}&season={s}&episode={e}`

Responses contain `primarySources[]`, `allProviders`, and `subtitles[]`. The adapter filters out `vidrock-*` rows so it does not duplicate Kunai's existing VidRock provider, and ships the proxied HLS URLs under `api.cineruv.website/api/proxy/master.m3u8` (which present clean `application/vnd.apple.mpegurl` playlists). `vidzee-*` rows are preferred ahead of obfuscated `cinejoy-*` rows when quality ties.

Duplicate frontends sharing this backend family (`api.movenerds.space`, `api.vidflix.live`, `api.movienerds.online`) were not added separately.

## Independence assessment

Measured final media hosts behind Cineruv's proxy:

- `cdn2.ngcloud.app` (VidZee DCloud)
- `i-arch-400.limtx454mso.com` (VidZee v4)
- `img1.hscow.com` (VidZee v6)
- `nebula.bright67.online` (CineJoy Ultra)
- `erebus.cursed.st` (CineJoy Polaris, up to 4K)
- `ss-cf.ehgfdas.workers.dev` (VidNest FlixHQ, seen on GoT S01E01)

None overlap the VidLink, VidRock, Rivestream, Movy, VidBolt, or FileSuN API hosts.

## Live evidence — 2026-12-22

- `bun run providers:check cineruv`: **plays**, `11.2 s` total wait to first frame.
- Visually inspected Fight Club frame at 60s (`1920x800`, 2.40:1 opening neural-zoom credits shot, 716,888 B).
- 5-title `mpv` playback check (`--start=60 --frames=1`):

| Title                  | Played | Duration | Resolution | Host                         | Subtitles | Audio |
| ---------------------- | ------ | -------- | ---------- | ---------------------------- | --------- | ----- |
| Fight Club             | yes    | 7984 s   | 1920x1080  | `cdn2.ngcloud.app`           | 38        | `en`  |
| Inception              | yes    | 8888 s   | 1080p      | `cdn2.ngcloud.app`           | 38        | `en`  |
| The Matrix             | yes    | 8178 s   | 1080p      | `cdn2.ngcloud.app`           | 0         | `en`  |
| Breaking Bad S01E01    | yes    | 3480 s   | 1080p      | `cdn2.ngcloud.app`           | 32        | `en`  |
| Game of Thrones S01E01 | yes    | 3156 s   | 1920x1080  | `i-arch-400.limtx454mso.com` | 41        | `en`  |

Note: `cineruv`'s `cdn2.ngcloud.app` Fight Club playlist measured 7984 s (about 6 min shorter than theatrical 8340 s) and Game of Thrones S01E01 measured 3156 s (about 9 min shorter than 3700 s); both are full titles, not promo clips.

`localOnly: true` / `relaySafe: false` until the relay allowlist is explicitly updated.
