---
status: current
lastReviewed: "2026-12-28T16:20:46Z"
---

# AniLight dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Browser headers, curl-impersonate fallback, and request reduction (2026-12-29)

- **403 root cause:** `api.anilight.live/api/sources/session` started rejecting requests without browser Fetch Metadata headers (`invalid_fetch_metadata`) and rejecting Bun/plain-curl TLS handshakes with Cloudflare `Just a moment...`. Sending `Sec-Fetch-Site: same-site`, `Sec-Fetch-Mode: cors`, `Sec-Fetch-Dest: empty` over the repo's existing `curl-impersonate` fallback (`packages/providers/src/anilight/transport.ts`, mirroring Movy) returned HTTP 200 with a 24-hour `sessionToken` (`expiresAt`).
- **429 reduction (fewer requests per resolve, never dodging the limit):**
  1. Cached `sessionToken` in memory (keyed on `context.fetch ?? context`, never persisted to disk) until `expiresAt - 60_000`, with a single refresh on 401/403 (never on 429).
  2. Keyed the existing `watch` episode-list `TTLCache` on `context.fetch ?? context` instead of `context` (`ProviderEngine` allocates a new `ProviderRuntimeContext` per resolve, so the old `WeakMap<context>` never hit across resolves).
  3. On automatic starts (`!complete`), AniLight now queries `backup=false` first and calls `backup=true` only when the primary fails (non-429), times out, returns empty, or fails `verifyCandidateStream` — cutting `/sources` requests in half on healthy starts.
- **Measured after fix:**
  - `providers:sweep anilight` Round 1: **`12/12`**, median **`9.4 s`** (0× HTTP 429).
  - `providers:sweep anilight` Round 2: **`12/12`**, median **`10.7 s`** (0× HTTP 429).
  - Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`): **`3/4`** (`12.8–20.5 s`; `Steins;Gate` returned no playable streams).
  - Frame check: `/var/tmp/kunai-anime-frames/anilight/00000001.png` (Jujutsu Kaisen E1) — crisp 1080p anime video, no watermark.
- **Per-step timing (one source alone, 2026-12-29):**
  - Frieren (cold process): `resolve=6318ms` (first Bun fetch `check-exists` CF 403 `313ms` before falling back to `curl_chrome151`, plus DoH + `watch` + `session` + `sources` + `HEAD 200 530ms`), `mat=0ms`, `mpv=4060ms` (ttff `3240ms`).
  - Jujutsu Kaisen (warm process): `resolve=3819ms` (`HEAD 200 220ms`), `mat=0ms`, `mpv=3156ms` (ttff `2319ms`). Total warm start **~7.0 s**.

## Mirror recovery (2026-12-28)

A failed primary request used to discard a usable backup, and a stalled mirror
could consume the entire 12-second resolution budget. Automatic starts now
start probing after 800 ms if the other mirror is still pending. A failed
probe keeps the second mirror in play. A verified early result is marked
incomplete and stays out of the stream and source inventory caches. Explicit
refresh, pinned choices and quality-first mode wait for both responses. The normal media probe
still checks the selected stream. Fixture tests cover a missing primary, a
stalled primary and a missing backup.

## Identity and lane

- Config/provider id: `anilight`
- Lane: anime
- Site/API: `https://anilight.live`, `https://api.anilight.live/api`
- Production adapter: `packages/providers/src/anilight/direct.ts`
- Fixture suite: `packages/providers/test/anilight-direct.test.ts`

## Reverse-engineered contract

The frontend bundle uses:

- `/search?q={query}&hideAdult=true`
- `/anime/check-exists?anilistId={anilist}`
- `/anime/{slug}`
- `/watch/{slug}`
- `/sources?id={id}&episode={episode}&language=sub|dub&backup=true|false&refresh=1`
- source-session verification endpoints that the direct adapter does not need for the recorded playback lane

AniList ids bridge to provider-native slugs through `check-exists`. Episodes keep provider-native numeric episode identities. Sub and dub are separate source queries. Source URLs are opaque but are played through the declared media proxy, observed as `https://media.satella.buzz`; the adapter preserves that URL shape rather than inventing a local crypto scheme.

## Live verification — 2026-12-22

- **Root cause of 1/3 failures (6/9 previously; 5/6 before fix):** `checkExists`, `searchRows`, and `fetchWatch` went through `context.fetch.fetch` (DoH), hitting intermittent 1.5 s timeouts on `1.1.1.1` / `1.0.0.1` (~3–4.5 s wasted on cold start), and `fetchWatch` re-downloaded the ~929 KB One Piece episode list on every call with no cache. Combined, cold resolves ran 8–18 s and hit the 12 s timeout.
- **Fix:** Routed `checkExists`, `searchRows`, and `fetchWatch` through the existing `playerNetworkContext(context)` (same `api.anilight.live` host already used for `/sources/session` and `/sources`) and added a per-context `TTLCache` (5 min TTL, 64 entries) in `fetchWatch`.
- **After fix (6 cold runs):** 6/6 resolved in `3.11–4.08 s` (median `3.87 s`); `bun run providers:check anilight` played in `13.5 s` end-to-end.
- **5-title matrix:** 5/5 played on `media.satella.online` (note: media edge moved from `media.satella.buzz` to `media.satella.online`): Black Clover S2 E1 (`7.0 s` resolve / `4.5 s` mpv, 1430 s, 1920x1080 PNG verified), One Piece E1100 (`5.4 s` / `4.8 s`, 1431 s), Cowboy Bebop E1 (`3.3 s` / `4.5 s`, 1483 s), Your Name. (`3.4 s` / `5.5 s`, 6396 s), Frieren E1 dub (`4.6 s` / `4.9 s`, 1560 s, `en`).
- **Session binding note:** `/sources/session` still binds `net` to `v4:...` vs `v6:...`, though a `v4` source URL answered `206` over IPv6 in this check.

## Live evidence — 2026-11-27

Capability audit in an isolated profile, with provider-native search and episode listing exercised before resolve:

- Search: One Piece resolved to provider id `one-piece-ygce` (8 results); Dandadan resolved to `dandadan` (3 results).
- Episode catalogs: One Piece returned 1,180 rows; Dandadan returned 12 rows, both with provider-native episode identities.
- Resolve/probe: 4/4 cases resolved and independently probed reachable — One Piece episode 1 sub+dub and Dandadan episode 1 sub+dub.
- Decode: mpv `--vo=image` wrote `/var/tmp/kunai-batch1-frames/anilight-one-piece-e1-sub.png`; the PNG was opened and confirmed as real 1440x1080 video.
- Resolve latency measured in the audit: 3.42-5.27 s; independent probes took 0.79-1.24 s.
- Servers/source labels: `Sub kira`, `Sub misa backup`, `Dub kira`, `Dub misa backup`.
- Qualities: 1080p MP4 primary rows plus `auto` HLS backup rows.
- Audio: Japanese in sub lanes and English in dub lanes.
- Subtitles: One Piece episode 1 exposed English; Dandadan episode 1 exposed Arabic, German, English, Spanish, French, Italian, Portuguese, and Russian through `api.anilight.live/api/proxy/captions`.
- Media edge: `media.satella.buzz`; successful MP4 lanes carried no provider-required media headers.

The backup `misa` lane was inventoried but not independently decoded; the audit decodes one proof per provider rather than every source row.

## Independence assessment

`api.anilight.live` and `media.satella.buzz` do not overlap the currently measured HiAnime, KickAssAnime, AnimeGG, Miruro, or AllManga hosts. Because `media.satella.buzz` is a proxy, the ultimate origin host is hidden; independence is established at the API and playback-edge layer, not proven for the concealed origin.
