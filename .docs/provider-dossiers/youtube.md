---
status: current
lastReviewed: "2026-12-26T05:38:39Z"
---

# Provider: YouTube (`youtube`)

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Live capability audit (2026-11-27)

**Status: working.** Provider search selected the canonical `Me at the zoo`
upload (`youtube:jNQXAC9IVRw`). Resolution returned 24 yt-dlp formats in
2.02 s, spanning 144p and 240p because that is what the 2005 source video
carries; no higher-quality absence should be inferred from this fixture.
German and English subtitle tracks were exposed.

The watch-page locator is intentionally not probed as an ordinary direct
media URL. Playback proof instead came from the yt-dlp/mpv path, which wrote
a real 320x240 PNG frame. Actual dependencies remain YouTube watch metadata
plus Google-hosted media endpoints selected by yt-dlp; no relay is involved.

## Sweep dependency (2026-11-24)

The November 23 hosted provider sweep had no yt-dlp executable. It reported an
exhausted resolve before making a playback request. The sweep workflow now
installs yt-dlp and Deno before probing. The sweep enables YouTube metadata
extraction and requires at least one video format for a healthy row. A local
probe using the pinned executable discovered 38 video formats for the same
fixture. The first hosted observation with the tools installed is pending.

## Summary

- **Runtime class:** `mediaKinds: ["video"]` — the video-mode provider, not a
  movie/series adapter. Identity is a YouTube watch URL or ytsearch result.
- **Production module:** `packages/providers/src/youtube/*` (in
  `loadProductionProviderModules()`).
- **Split:** search metadata via Invidious/Piped instance pool (with yt-dlp fallback); playback extracts direct video/audio addresses, headers, subtitles, chapters, and `expire` timestamps in a single `yt-dlp -J` pass and hands them directly to mpv or VLC, falling back silently to `youtube.com` watch URLs via mpv's `ytdl_hook` (or `findYoutubeMediaAddresses` for VLC) when a direct address is absent, expired, or fails to open.
- **`relaySafe: false` + `localOnly: true`, by design:** resolve and playback
  both depend on a local `yt-dlp` binary — `Bun.spawn` in `spawn-ytdlp.ts`.
  Nothing about the lane can run in a serverless relay; declaring it would
  be a lie the relay registry would happily repeat.

## Failure contract

Search artwork is normalized before entering catalog rows. Instance-relative
`/vi/` and `/vi_webp/` image paths become canonical HTTPS YouTube CDN URLs;
invalid relative paths fall back to the video-id thumbnail. The catalog poster
resolver also repairs these paths in older cached rows, rather than treating
them as TMDB poster names. Channel artwork requires an absolute HTTPS URL.

Tracks marks the current connection as selected, not as proof of playback.
Resolved subtitle inventory is reported as available; only mpv observations
establish the active subtitle and its visibility.

`metadata-failure.ts` classifies yt-dlp's stderr (thrown verbatim by
`fetchYtDlpVideoInfo`) into two buckets:

- **Terminal** — yt-dlp reached YouTube and was refused (unavailable video,
  region-block, removed): playback would fail identically, so the failure is
  non-retryable and honest.
- **Transient** — yt-dlp never got an answer (spawn timeout at
  `spawn-ytdlp.ts`, broken pipe, resolver churn): retryable, because the next
  attempt plausibly succeeds.

`invidious-instance-pool.ts` excludes overlay-network instances (no proxy we
would ever spawn) and marks per-instance failures so a bad instance is not
retried in a loop.

## Why the comparisons stop here

The provider-floor rules that govern the movie/series adapters (cycle engine,
`providerCycleCandidateTimeoutMs`, `shouldStopAfterFailure`, relay upstream
hosts) do not apply: there is no multi-candidate HTTP cycle — one spawn per
probe, one watch URL per playback. Timeout/retry semantics live in the spawn
wrapper, not `runProviderCycle`.

## Known gaps

- The normalized metadata schema is v6: format IDs, direct playable URLs,
  paired audio tracks, sanitized headers, and `expire` timestamps survive
  caching (capped to the earliest URL `expire` minus a 60 s margin). Older
  normalized schemas refetch rather than inventing exact IDs or URLs.
- Default `extractorArgs` asks for `visionos,web`: about 2 s sooner than yt-dlp's
  own choice, with the same top qualities. When those clients are refused, the
  lookup runs once more without the argument and yt-dlp chooses. Several clients
  are also separate connection lanes, and availability can differ between them.
  HTTP 429 responses trigger exponential backoff in
  both yt-dlp (`--retry-sleep http:exp=1:20`) and Kunai's metadata service.
- SponsorBlock while streaming is a timing source
  (`apps/cli/src/services/youtube/SponsorBlockTimingSource.ts`), so mpv and VLC skip
  the same way. Only downloads pass the categories to yt-dlp. It gives no
  Premium-equivalent or ad-free playback guarantee.
- Desktop speed uses native mpv bindings, documented in the public shortcuts
  guide. Mobile is the separate terminal entrypoint in `apps/mobile/src/entry.ts`,
  with player handoff rather than a web layout or desktop mpv controls. Physical
  Termux/a-Shell input and VLC playback need device evidence through
  `bun run test:live:mobile-host-proof`; desktop fixtures do not qualify them.

- No live-recorded session evidence in this dossier — behavior notes are from
  source, not wire captures.
- Playback is delegated to mpv's ytdl hook, so mpv-side yt-dlp freshness is a
  real dependency (a stale youtube-dl-class extractor degrades playback
  without any Kunai-visible signal until the handoff fails).
