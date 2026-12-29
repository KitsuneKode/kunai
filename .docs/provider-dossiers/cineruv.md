---
status: current
lastReviewed: "2026-12-29"
---

# Cineruv dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Local playback check (2026-12-29)

The current adapter decoded 11/12 twice (typical waits 5.2 s and 5.7 s).
Dark S3E8 failed both times. A separate request with its title, year and
episode returned success with VidRock Atlas and Astra as the primary
rows. The duplicate filter correctly left no playable option. An empty
catalog response is therefore only one explanation for this miss.

## Live sweep & direct-unwrap fix (2026-12-29)

**Status: qualified — 11/12 on two sweeps (usually 5.7 s / 5.5 s, down from 9/12 at 10.8 s), 4/4 on non-sweep titles (6.1 s), `providers:check` 5.0 s.**

- Root causes of Severance S2E1 / The Office S5E14 `mpv` timeouts and 10.8 s typical wait:
  1. `api.cineruv.website/api/proxy/master.m3u8?url=...&headers=...` routes full video segments through Cineruv's own proxy, where full segments stalled >10–15 s even though `Range` probes passed.
  2. Source tie-breaking preferred `vidzee` (often 7–12 s+) ahead of faster `vpn84` (~4.5 s) and `cinejoy-ultra` (~2.8–6 s).
  3. Dark S3E8 genuinely returns `success: false, primarySources: []` from `api.cineruv.website/api/stream`.
- Fix:
  - Added `unwrapCineruvProxySource` in `packages/providers/src/cineruv/direct.ts` to unwrap `https://api.cineruv.website/api/proxy/master.m3u8` to its HTTPS upstream target with bounded `Referer` and normalized `Origin` (no trailing slash/path), keeping the proxy URL behind it as a fallback candidate if direct refuses.
  - Ranked `vpn84` and `cinejoy-ultra` ahead of `vidzee` when quality ties.
- Measured after fix:
  - Sweep #1 (12 titles): **11/12**, usually **5.7 s** (only miss: Dark S3E8, not in catalog).
  - Sweep #2 (12 titles): **11/12**, usually **5.5 s** (only miss: Dark S3E8, not in catalog).
  - Extra 4 titles (The Matrix, In the Mood for Love, Chernobyl S1E1, Better Call Saul S3E5): **4/4**, usually **6.1 s**.
  - `providers:check cineruv` (Fight Club, 30 frames): **plays** (**5.0 s**).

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

None overlap the VidLink, VidRock, Rivestream, or Movy API hosts.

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
