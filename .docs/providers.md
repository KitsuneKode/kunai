---
status: current
lastReviewed: "2026-12-29"
---

# Kunai — Provider Guide

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Use this doc when adding a provider, changing provider capabilities, or debugging stream resolution. It should explain the current contracts clearly without over-prescribing implementation style.

For new providers and major provider rewrites, start with the intake workflow in [.docs/provider-intake.md](./provider-intake.md) before writing scraper code. Provider work should produce a dossier first when the shape of the site is not already well understood.

For **auto-skip timing** (IntroDB + AniSkip), **MAL / catalog identity** for anime, and **templates for wiring new anime providers** into that pipeline, read [.docs/playback-timing-and-aniskip.md](./playback-timing-and-aniskip.md).

## Published status observations

The scheduled `.github/workflows/provider-status-sweep.yml` writes the configured
live probe results to `apps/docs/lib/generated-provider-status.json`. The probes
read `PROVIDER_ROSTER`, so they cannot drift from what the app ships.
The sweep allows 30 seconds for a resolve and records whether it returned
streams before the configured default attempt budget (12 seconds on Balanced).
Qualification describes that fixture and runner, before player handoff. An
explicit resolver refusal takes precedence over the front-door HEAD hint, and
URLs and query strings are stripped before publishing notes or logging them.

`.github/scripts/publish-provider-status.sh` uploads that file to the
`provider-status` prerelease. It never commits: `main` accepts changes only
through pull requests, so the daily commit it used to make was refused. The
newer observation wins, and publishing the same one twice changes nothing. The
status page reads the published file hourly and falls back to the copy in the
repository. If the scheduled sweep itself breaks, the workflow opens one issue.

Before a release, or when users report failures, run `bun run providers:check`.
It checks one fixture per source on your network. A full run requires ten
distinct film/TV providers, ten anime providers and YouTube. A requested lane
must meet its own target. Individual provider IDs are diagnostic.

Use `bun run --cwd apps/cli providers:sweep` to measure coverage across titles. On the twelve
fixtures in each lane, ten separate providers must each start at least five
films and five TV episodes, or ten anime titles, within the Balanced startup
budget. Run `bun run --cwd apps/cli providers:sweep app` separately for automatic playback with
fallback. Every scheduled title must start in budget. Missing results count
against the original list. These are startup checks, not full watches.

PirateXPlay, Anime Salt and AnimeLok share Ravok. After one of them fails to
start, automatic retries try independent hosts first. A manual choice stays
in control. A cached fallback is credited to the provider that produced it.

`generatedAt` is the actual sweep observation time and advances after a new
sweep even when every provider stays healthy. A daily freshness update is
meaningful evidence; do not suppress it as timing noise. This script fixes
publication plumbing; it does not run a new sweep or manufacture a healthy row.

Local Git regression tests exercise dirty-checkout preservation, one-artifact
publication, branch choice, fresh timestamps, idempotency, stale-result
protection, concurrent remote advancement and hook isolation. Windows skips
these Bash workflow mechanics; the publication job runs on Ubuntu.

## Direction: Provider SDK (Implemented)

Kunai uses a Provider SDK shape modeled after the Vercel AI SDK:

```text
apps/cli shell
  -> ProviderEngine (retry, timeout, fallback, abort)
  -> CoreProviderModule.resolve(input, context) -> ProviderResolveResult
  -> provider-result-adapter -> StreamInfo
  -> PlayerService (managed mpv or qualified Android handoff)
```

### Package Ownership

- `@kunai/types` — canonical TypeScript contracts: `ProviderModule`, `ProviderResolveResult`, `StreamCandidate`, `SubtitleCandidate`, `ProviderFailure`, `ResolveTrace`
- `@kunai/core` — `ProviderEngine` (orchestration, retry, timeout, fallback), `CoreProviderManifest`, `defineProviderManifest`, `resolveWithFallback`, cache-policy helpers
- `@kunai/providers` — direct-provider modules; the production roster is only what `loadProductionProviderModules()` registers (see the [production matrix](../apps/cli/test/live/provider-matrix-entries.ts) for tested IDs). The standalone `anidb` and `videasy` modules were removed; the AniSkip MAL lookup helper (`packages/providers/src/shared/anidb-identity.ts`) and the retired-id config migration remain. Research/candidate modules stay out of the resolver until they pass the provider quality gate. Modules implement `CoreProviderModule` + shared helpers (`resolve-helpers.ts`, `subtitle-helpers.ts`, `source-inventory.ts`, `direct-stream-source.ts`) + manifests co-located with modules.
- `@kunai/storage` — SQLite cache, history, health, source inventory, trace persistence
- `@kunai/schemas` — Zod validation schemas for all shared types
- `apps/cli` — Ink UX, mpv IPC, `ProviderRegistry` (engine compat wrapper), `provider-result-adapter`/`stream-request-adapter` (type conversion), playback orchestration

### Resolution Flow

```
User selects title + episode
  -> PlaybackResolveService
  -> engine.resolveWithFallback(input, candidateIds, signal)
  -> for each provider: engine.resolve(input, providerId, signal)  [built-in retry + timeout]
  -> module.resolve(input, context)  [provider-specific scraping]
  -> ProviderResolveResult { streams, subtitles, sources, variants, trace, failures, healthDelta }
  -> providerResolveResultToStreamInfo(result, title, subtitlePreference)
  -> StreamInfo { url, headers, subtitles, providerResolveResult }
  -> providerHealth.set(healthDelta)  [persist health for adaptive fallback]
  -> PlayerService
```

### Android stream qualification

Android support does not label whole providers mobile-compatible. Every final
`StreamInfo` is checked at the player boundary. The initial detached handoff
accepts only absolute HTTP(S) media URLs with empty headers and no cookies,
yt-dlp requirement, unresolved locator, local source, or external subtitle.
Anything else fails visibly before Android is launched; Kunai does not proxy or
rewrite media to make a candidate fit.

Production providers and fallback order remain exactly those loaded by
`loadProductionProviderModules()`. Provider-side curl or yt-dlp subprocesses may
still participate in resolution when available in Termux, but a final stream
that needs player-side yt-dlp or request headers is not handoff-safe. Qualifying
anime and TMDB lanes must be proven separately on a physical device before a
provider is reported as working on Android.

### Fallback Layers

Kunai has two fallback layers, and they should stay separate:

- **Global provider fallback** lives in `@kunai/core` / `PlaybackResolveService`. Automatic Fast and Balanced starts overlap slow providers. Explicit choices and Quality-first use sequential resolution.
- **Provider-local cycling** lives below a single provider. It tries that provider's sources, servers and variants within the provider attempt. The shared `ProviderCycleEngine` contract models candidate IDs, source/server/variant IDs, native labels, normalized language facts, failure classes, retry count, cancellation, and fallback requests.

Current provider migration is incremental. The shared cycle contract and core engine exist for providers that are ready to use it; provider modules that still own their local loops must emit equivalent source/variant trace events and preserve provider-native labels so diagnostics and UI can explain the path.

Classified offline or network-unavailable failures should stop provider-local
cycling early and prevent global fallback from blaming unrelated providers. Do
not write negative provider health for offline network evidence, cancellation,
or manual-diagnostic work.

User-control semantics:

- retry/recover: retry the current playback intent with fresh evidence
- next server/source: skip the current provider-local candidate when that provider exposes more candidates
- fallback provider: stop the active provider and let global fallback choose the next compatible provider
- cancel: abort resolution without marking the provider unhealthy

### Fallback ordering

A provider switch or an explicit source or stream selection gives that provider
the first attempt. Manual recovery and `/recompute` stay with the chosen provider.
Automatic playback can start with an eligible provider that worked for this
title before. A recent failure gives healthy alternatives the lead for five
minutes, including on a fresh cache hit. A successful lookup clears a lookup
failure. Only playback success clears fresh player failure evidence early.

Among fallbacks, healthy and unknown providers precede degraded ones.
Configured entries keep their relative order within a health group.
`medianResolveMs` sorts only providers outside the configured list.

On desktop, the first backup starts after 500 ms on Balanced or 400 ms on Fast
if the first provider is still resolving. A failed attempt frees its slot
immediately — retryable failures move to the tail behind untried providers, and
429 rate limits stop retrying and yield to healthy alternatives for five minutes.
Two attempts normally run at most. Two more delay intervals without an answer
permit one additional attempt, without resetting the countdown on fast non-matches.

During a race, `verifyCandidateStream` uses a single probe of up to 2.5 seconds
per stream. It reads up to 256 KiB of a direct file or first HLS segment.
The phone and desktop share `videoKeepsUp` in `packages/core/src/video-pace.ts`.
The engine keeps a slow stream or a known language mismatch in reserve for
up to 1.2 seconds. A matching stream takes priority among reserves. The
winner cancels outstanding work. A verified HLS candidate reuses both its
guarded master and variant playlist reads once during preparation if its URL
and headers still match, and inlines single-variant VOD media playlists when no
separate `#EXT-X-MEDIA` URI renditions exist so mpv opens segment 0 directly.

### Provider Geo Relay

Kunai supports an optional user-owned provider RPC relay for regions where
provider metadata APIs are geo-blocked or return captcha placeholders such as
AllAnime `NEED_CAPTCHA`.

Important boundaries:

- The relay is **metadata-only by default**. Provider API/search/source JSON can
  route through `/rpc/:providerId`, but mpv still receives the final CDN URL and
  streams directly from the nearest CDN edge.
- Kunai ships no shared public relay URL. Users deploy `apps/relay-server`
  themselves, usually to a US Vercel region.
- The relay is not a generic proxy. Every upstream URL must match the selected
  provider manifest `relayProfile.upstreamHosts`.
- `providerRelay.baseUrl` empty means direct fetches only and zero relay
  overhead.
- `KUNAI_RELAY_BASE_URL` and `KUNAI_RELAY_TOKEN` can override local config for
  smoke tests without persisting secrets.

Local smoke flow:

```sh
bun run dev:relay
export KUNAI_RELAY_BASE_URL=http://127.0.0.1:8787
bun run test:live:relay-allanime
```

To test the relay already stored in the real Kunai config without copying its
credentials into the shell, run `bun run test:relay`. The wrapper reads the
config without modifying it, preflights `/health` with Bun's own fetch path, and
then launches the same isolated AllAnime smoke profile. It logs only the relay
origin, token presence, health provider count, and a bounded network failure
code. Explicit `KUNAI_RELAY_*` values still override stored values.

Use `apps/relay-server/README.md` for Vercel deployment and security notes.

### Endpoint quarantine (dead mirrors)

Providers share a persisted endpoint-health gate on `ProviderRuntimeContext.endpointHealth`:

- **route-dead** (HTTP 404/410): quarantine ~24h in `provider_endpoint_health` (cache DB).
- **server-error** (persistent 5xx): quarantine ~1h, triggered by failures across ≥2 distinct titles **or** ≥3 consecutive failures on a single title. The single-title trigger exists because normal viewing stays on one title, so the distinct-title rule alone never fired in practice. A success clears the streak.
- **transient** (timeout/network): in-memory cooldown only; never persisted.

`runProviderCycle` skips quarantined candidates (`source:skipped`, reason `quarantined`) and records failures/successes by class. Runtime quarantine learns dead endpoints; no production provider ships curated route seeds. VidLink participates per-endpoint across its two hard dependencies (`vidlink.pro` API and `enc-dec.app`): classified non-OK statuses feed the gate (429/403/timeout/network → transient, persistent 5xx → server-error), while 404 stays title-shaped and never records health evidence. AllManga keys its cycle candidates on the stream's own source host (`metadata.sourceHost`), so a mirror host that refuses the resolve-gate probe (`endpointScoped`) is quarantined once instead of being re-probed on every resolve; a host that merely lacks the title stays in the pool. A pinned title source is cleared when its endpoint is quarantined. Sequential probes can accept a timeout as unverified. A timeout cannot win an automatic race. Definitive HTTP refusals fail the probe, and playback preflight re-resolves the same provider once with `intent: "refresh"` before cross-provider fallback.

The same module DNS-checks probe answers only on the platform `fetch` captured
at load. A stubbed or injected `fetchImpl` owns its destinations, so unit tests
that replace `globalThis.fetch` do not depend on how `example.com` resolves.

**Every 4xx is definitive at the resolve gate.** `isDefinitiveHttpStatus` in
`packages/providers/src/shared/stream-reachability.ts` treats the whole 4xx range
as a refusal. 429 was briefly excluded on the theory that a CDN throttling a CLI
probe says nothing about playback; live testing on 2026-08-24 disproved it —
VidLink's CDN answers 429 to GET, HEAD and ranged GET alike on every candidate,
so passing the gate only handed mpv a 587-byte nginx error page. Failing here is
what lets a working provider take over. Any future exception needs evidence that
the stream _plays_, not merely that a probe passed.

Automatic direct-file probes and HLS segment probes reject image containers even when labelled as video. HTML-labeled HLS fragments need positive TS or complete fMP4-header evidence.
For fMP4, each track-run data offset must begin inside the declared `mdat`
payload: at/after its payload start and strictly before a finite end. Declared
`trun` sizes, or a `tfhd` default size when the run omits them, must fit the
remaining media-data extent; exact-end samples are valid. Counts without an
entry table use constant-time exact arithmetic, and box ends must stay in the
safe integer range. Explicit run sizes override defaults. A prefix may truncate
the media body, but may not claim known sample bytes outside its own declared
box. Open-ended `mdat`, and sample sizes supplied only by the initialization
segment's `trex`, retain structural-prefix validation; this probe does not decode
the complete media.

**The gate walks candidates, it does not judge one.** `resolveDirectStreamSource`
probes up to `RESOLVE_GATE_MAX_PROBES` ranked candidates and takes the first that
answers, so one dead or hotlink-protected URL no longer condemns its working
siblings. It stops immediately when `context.signal` aborts — a cancelled resolve
returns cancellation rather than handing off a selection or recording a stream
failure. Definitively refused stream requests are removed before constructing
selectable variants; a refusal on one URL does not remove healthy paths on the
same CDN. `not-found` remains in the trace for title-level recovery, but carries
no provider availability failure delta. Transport, timeout and server failures
continue to report provider health evidence.

### Source packs

A source can be fixed without an app release. Every merge to `main` that touches
the sources can be published as one signed file, and installed apps pick it up
on their own. This is the default way to ship a source fix; the hotfix manifest
below is for the smaller case of moving a host or switching a source off.

- **What is in it.** All sources except YouTube (`SOURCE_ROSTER` in
  `packages/providers/src/source-roster.ts`), bundled into one script of about
  120 KB. A pack also brings sources the app never shipped (Kunai 0.7 and later;
  older apps ignore them). They join at the next start, after the shipped ones
  unless the hotfix manifest's lane order says otherwise, and leave when the pack
  is rolled back. A retired id never comes back this way.
- **Contract.** `packages/providers/src/pack/` is the whole boundary.
  `format.ts` is the manifest, `host.ts` the only things a pack may import
  (`PACK_BUILTINS`, `PACK_BUN_APIS`). Apps already installed cannot be changed,
  so the build refuses a pack that needs anything else. Raising
  `SOURCE_PACK_API` cuts older apps off from updates; do it only when there is
  no other way.
- **Shared state.** A pack carries its own copy of `@kunai/core`, so an app and
  a pack would each have their own hotfix manifest and error classes. What must
  be one goes through `packages/core/src/across-copies.ts`.
- **Trust.** It is code, so it is signed with the release key, not the manifest
  key. The app checks the signature, then the checksum, then runs it
  (`apps/cli/src/services/providers/source-pack.ts`). Only
  `packages/providers/src/pack/host.ts` may turn text into code
  (`removed-bun-features.test.ts`).
- **Newer wins.** A revision is the commit time of the build. The app knows its
  own (`import.meta.kunaiSourcesRevision`), so an app update quietly retires an
  older pack. A checkout has no revision and ignores packs.
- **When it is fetched.** After the first screen is up, at most every six hours;
  when a source goes down, at most every 15 minutes; and on
  `kunai providers update` or Settings, Source updates. The new sources take
  over without a restart, and a stream that is already resolving keeps the old
  ones (`source-updates.ts`, `live-sources.ts`).
- **Ways back.** `kunai providers rollback` returns to the previous pack, then to
  the bundled sources, and automatic updates stay off until someone asks for
  one. `reset` removes packs. "Fix sources automatically" in Settings stops the
  checks; an update that is already installed stays in use. A pack that does not load is refused for good and the bundled
  sources stay.
- **Publishing.** `.github/workflows/source-pack.yml` builds the pack, tries
  every source, and waits for approval of `release-production`. It then signs,
  runs the pack in the newest released app, and uploads to the
  `provider-manifest` release. CI runs a pack in a compiled binary on every
  change, since only a compiled binary can prove that it works.

### Signed provider hotfix manifest

Upstream hosts and crypto constants rotate faster than binaries ship, so a
provider can be patched at runtime by a **signed manifest** instead of a release.
The manifest (`packages/providers/src/shared/manifest-bundle.ts`) carries, per
provider, a `baseUrl`, `mirrors`, `deadServers`, `disabled`, and
`cryptoOverrides`, plus optional per-lane priorities. Adapters read it through
`packages/providers/src/shared/hotfix-runtime.ts`
(`getEffectiveProviderMirrors`, `getProviderCryptoOverride`); bundled values are
always the fallback.

- **Trust.** Envelopes are Ed25519-signed. The project's own channel is pinned
  in `apps/cli/src/services/providers/provider-manifest-pin.json`: a fixed URL
  on the repository's `provider-manifest` prerelease plus the public keys allowed
  to sign it (read by `provider-manifest-pin.ts`). The channel is inert while no
  key is pinned; `scripts/setup-signing-keys.ts` pins one. An operator's own
  channel replaces the pin entirely: `KUNAI_PROVIDER_MANIFEST_PUBKEYS` takes
  precedence, and with operator keys the pinned URL is never used, so a fork's
  keys never verify the project URL. This differs from the relay on purpose:
  the relay carries user traffic through someone's server, the manifest is
  signed metadata the project publishes about its own providers.
- **Lifecycle.** `kunai providers update --url <https>` fetches, verifies, and
  caches it (`--dry-run` to inspect); `providers status`, `verify`, `rollback`,
  and `reset` are the ways back out. The previous manifest is kept as a backup
  for rollback. An expired manifest (`expiresAt`) drops back to bundled
  defaults on read.
- **State file** (`providers-manifest-state.json`) outlives a cache purge. It
  records `highestRevision` and the `payloadSha256` of that revision's body, so
  a lower revision, or a different body re-signed under the same revision, is
  refused without `--force` even after the cache is deleted. `rollback` and
  `reset` set a `hold` that the background refresh honours (otherwise the next
  launch would reinstall the newer manifest); an explicit `providers update`
  clears it. `reset --force` also drops the revision floor.
- **Install-time checks** beyond the signature: every lane keeps at least one
  provider, and an `allanime` `cryptoOverrides` that names a `buildId` must be a
  complete rotation profile, since an incomplete one falls back to the bundled
  constants without any signal. The state lock waits on a deadline and fails
  fast if its path is a directory. JSON failures from `kunai providers` share
  the agent shape `{ ok: false, schemaVersion, error }`.
- **Runtime guards.** Requests to an origin the manifest introduced (`baseUrl`,
  `mirrors`, URL-valued `cryptoOverrides`) follow redirects by hand in
  `providerFetch` (`packages/providers/src/runtime/fetch.ts`), and every hop must
  pass `isSafeManifestHttpsUrl`; bundled-host traffic keeps normal fetch
  semantics. Single-host adapters resolve their host through
  `requireEffectiveProviderHost`, so `deadServers` covering every host throws
  `ProviderHostsRetiredError` and the engine moves on, instead of calling the
  retired bundled host.
- **Startup.** `activateCachedProviderHotfixManifest`
  (`apps/cli/src/app/providers/provider-definitions-actions.ts`) re-verifies the
  cached manifest and makes it live before the first resolve, offline included,
  in the interactive shell and in headless `-S --json` search;
  without it a manifest would apply only in the process that fetched it.
- **Background refresh.** `maybeBackgroundRefreshProviderManifest` refreshes at
  most every six hours, only when a URL (operator or pinned) and trusted keys
  are both in force, and fails silently offline.
- **Urgent refresh.** When a provider's health transitions into `down`
  (`PlaybackResolveService` → `onProviderDown`, wired in
  `apps/cli/src/container/bootstrap-providers.ts`), Kunai checks the manifest
  through `maybeUrgentProviderManifestRefresh`: a 15-minute cache-age gate
  instead of six hours, at most once per 15 minutes per process, same opt-in and
  offline rules. A fix that is already published applies to the next resolve.
- **Priority.** `applyHotfixToProviderBootstrap` merges manifest lane priorities
  and `disabled` flags into the user's priority. Two consumers must agree: the
  provider registry (pickers, `apps/cli/src/app/providers/provider-definitions-actions.ts`)
  and playback admission and fallback order (`createOrderedModulesGetter` in
  `apps/cli/src/container/bootstrap-providers.ts`). The playback side reads the
  manifest on every resolve through the expiry-aware getter, so an expired
  manifest stops excluding providers immediately. The registry holds a copy, so
  `reloadProviderRegistryPriority` arms one unref'd timer for `expiresAt`
  (clamped to the `setTimeout` ceiling and re-armed) that restores it.
- **Authoring.** `scripts/generate-hotfix-manifest.ts` builds an unsigned
  manifest (optionally from a provider status report);
  `scripts/sign-provider-manifest.ts sign` signs it.

`kunai capabilities --json` (`apps/cli/src/services/agent/run-capabilities.ts`)
publishes the machine-readable contract scripts and agents can rely on —
subcommands, flags, themes, HDR modes, the live provider list, the manifest
schema, and the headless routes — and `kunai -S <query> --json`
(`run-headless-search.ts`) searches without starting the shell.

### Persistent provider cache (`context.cache`)

`ProviderCachePort` (SQLite-backed) survives process restarts — a cold Miruro
resolve was measured at 12s where a warm one is 0ms, so stable data belongs
here. The rule is _what may be persisted_, not whether to cache:

- **Persist:** episode lists/catalogs, id mappings (AniDB `malId`/`anilistId`/
  `officialAid`, official episode titles), manifest _structure_ — data that is
  effectively immutable for its TTL class (`episode-list`, `provider-metadata`,
  `catalog-static`).
- **Never persist:** resolved stream URLs, signed cookies/headers, or any value
  whose validity is tied to a session or a signature. Those stay in memory
  (or at `session`/`stream-manifest` TTL at most). VidLink's `enc-dec` output
  is the edge case that _is_ allowed: it is a deterministic function of the
  tmdb id, not a signed artifact, so it persists inside its own 30-minute
  window — and a port hit must not re-write the entry or it would outlive the
  window indefinitely.
- Miss-or-expired must degrade to a refetch, and a port failure degrades to
  `null`/no-op — the provider never fails because the cache did.
- Namespace keys `<provider>:<purpose>` (`hianime:episodes`,
  `vidlink:enc-dec`) so `/reset-provider-health`-style
  sweeps can scope them.

**Stream verification has two boundaries.** Production direct providers route
resolve-time candidate checks through the shared `verifyCandidateStream` gate,
directly or through its candidate walk. Coverage derives the adapter keys from
`loadProductionProviderModules()` rather than maintaining an eight-provider
list beside a twelve-provider registry. YouTube's watch-URL/ytdl runtime and
Miruro's measured probe-budget limitation have explicit exemptions in
`packages/providers/test/provider-resolve-gate-coverage.test.ts`; an exemption
is not direct-media verification.

Movy, HiAnime and AnimeGG check the chosen stream first and walk at most three
ranked candidates. Definitively refused hosts are removed from returned streams
and variant inventories. KickassAnime checks its single master, including its
media playlist/segment through the shared HLS probe, and cannot report success
for a definitively missing master. Cancellation during the probe returns a
cancelled result without a provider-success event. The candidate's own headers
are passed to its probe, not reconstructed separately. Slow/indeterminate probes
retain the shared unverified policy; this does not attest that playback will work.

The playback preflight is the universal boundary: any stream
that is not provider-attested inside `playbackTrustMs` is probed at handoff, and
the probe races mpv's `loadfile`, so it adds no wait — a definitive dead URL
fails fast only when mpv itself also fails. Stream age alone used to waive that
probe for the first five minutes (`recent-resolve`), which let autoplay
replacements hand mpv URLs no code had ever fetched; the waiver now requires
attestation (issue #459). Attestation belongs to the stream the provider
selected and probed: picking a sibling from the same inventory (Tracks source
or quality, an exact stream pin, a blocked-URL skip) sets
`streamReachabilityVerified` to false, so the new pick is probed at handoff
(`reselectResolveResultStream` in `services/providers/provider-result-adapter.ts`).

**VidLink needs the browser playback environment (2026-08-24).** Without an
`x-playback-environment` header, `vidlink.pro/api/b` answers with
`deliveryType: "file"` — direct MP4s on `bcdn.hakunaymatata.com` flagged
`requiresProxy`, which return 429 to every non-browser client and 403 with no
referer. Sending `webkit` switches delivery to a DASH manifest on
`sacdn.hakunaymatata.com`, and the CloudFront cookies that authorise it arrive
in `stream.playlistHeaders`. That cookie has to reach the manifest fetch, the
segment fetches, and the resolve-gate probe; without it the host answers 403.
Verified end to end with mpv decoding frames for both a movie and an episode.

Two consequences worth keeping in mind. The signed cookie carries `TTL: 3600`,
so a cached resolve older than an hour will 403 on replay. And mpv only has
dedicated options for referer and user-agent — everything else a provider
attaches has to ride `http-header-fields`, which is why
`normalizeStreamHttpHeaders` forwards unknown headers instead of dropping them.
Those fields (and `ytdl-raw-options`, which can carry a PO token) never ride
mpv argv: `writeMpvSensitiveConf` writes them to an owner-only `--include`
conf next to the IPC socket, deleted once the endpoint proves mpv's startup
parse is done — argv is world-readable via `/proc/<pid>/cmdline`.

**Per-candidate timeouts are clamped to the attempt budget.**
`providerCycleCandidateTimeoutMs` (in `packages/core/src/provider-attempt-budget.ts`)
holds a provider's chosen `candidateTimeoutMs` below the attempt timeout it runs
inside. Miruro and the retired Videasy adapter both requested 20s inside a 12s
`balanced` attempt, so the bound was unreachable and one hung mirror consumed the
whole attempt with nothing attributable in the trace. Providers still pick their
own value: Miruro wants a short bound so it can walk past a blocked mirror.

Provider priority is user-configurable:

- `provider` / `animeProvider` remain the default provider for a new session mode.
- `providerPriority` controls movie/series fallback and picker order.
  New profiles start with `imovies`. The fallback order in
  `packages/config/src/defaults.ts` is `["vidrock", "kaizoku-films", "cineruv", "rivestream", "cyneva", "punkflix", "movy", "vumeto", "modiplay", "vidlink"]`.
  Revision 15 retired Videasy and removed saved `videasy` and `vidking` entries.
  Revision 18 retired MoanaTV: it answers other apps with a fifteen second
  notice asking people to watch on its own site, for every title.
  Revision 19 leads with Movy and retired FileSuN (its operator asks apps to
  stay away), VidBolt, AnimeOnsen and AnimeParadise (none plays any more).
  Revision 20 adds PunkFlix, Kaizoku Films and Kaizoku.
  Revision 21 adds PirateXPlay.
  The picker preserves configured order regardless of provider health. For
  what each row says about its provider, see
  [title-provider-health-and-cache-reset.md](./title-provider-health-and-cache-reset.md).
  Other unlisted providers stay reachable after configured entries unless
  explicitly switched off.
- `animeProviderPriority` controls anime fallback and picker order.
- `disabledProviders` is a separate user-owned exclusion list, editable in
  Settings or `/providers`. Disabled providers remain visible for re-enabling,
  but catalog handles, fresh resolves, fallback, caches and prefetch cannot use
  them. An all-disabled lane stays unavailable and explains how to enable one.
  Changing a switch updates the live registry immediately and preserves other
  settings; priority order alone never implies exclusion.
- Priority lists are applied when the provider engine is built and read again
  during playback resolve, so settings changes affect fallback order without a
  restart.
- Unknown provider ids in priority arrays are ignored at runtime; known providers not listed stay available after configured entries.

## Source Model

Use this conceptual hierarchy:

```text
Provider
  -> Source / Mirror
    -> Variant
```

Do not force every site into a fake full tree. Some providers reveal quality, subtitle, hard-sub, or audio data only after browser interception or final manifest resolution. Represent those as candidate metadata and trace evidence.

Provider results should eventually include:

- selected stream candidate
- all discovered stream candidates when possible
- all usable subtitle candidates when possible
- provider/source/mirror trace events
- structured failures
- cache policy or cache hints
- health deltas for provider/source availability

The app should be able to choose provider, source/mirror, quality/variant, audio, and subtitle when the provider exposes enough information.

Request economy rule: do not add provider calls just to make a richer UI. If a
provider already receives sources, variants, subtitles, artwork, thumbnails,
timing hints, external IDs, or native source labels while resolving the selected
playback intent, preserve those facts in `ProviderResolveResult`,
source-inventory cache, and diagnostics. If a fact requires another expensive
endpoint, expose it as unknown/deferred until a user action or budgeted lane
justifies that request.

Subtitle policy:

- config chooses the default subtitle language
- providers expose every usable subtitle candidate they found
- playback should attach all usable subtitle tracks to mpv when possible so users can switch without restarting
- missing subtitles should be explicit trace/diagnostic information, not a silent absence
- late subtitle lookup is allowed after playback starts when provider/cache inventory does not include the configured subtitle language; merely having some unrelated subtitle track must not block Wyzie fallback

Startup priority policy:

- `balanced` is the default and targets ready 1080p playback without extra foreground work: higher rungs do not win merely because they exist, and playback steps above 1080p only when nothing at or below that target is ready.
- `fast` selects the first validated ready stream from the provider-local cycle, even if returned inventory is displayed quality-sorted.
- `quality-first` may spend a bounded foreground budget on richer candidates such as AllManga `Ak`, but required fallback work is not bounded away when baseline candidates are unusable.
- Startup priority is part of stream-result cache, source-inventory, and resolve-work identity so `fast` and `quality-first` results do not masquerade as each other.

Playback selection and language policy:

- **Selection stack (highest wins):** per-episode override → title-level manual source default (`{ providerId, titleId } → sourceId`) → provider auto-select (including global `favoriteSourceNames`) → startup priority chain inside the provider.
- **Cross-episode carry:** only `sourceId` persists across episodes; never carry `streamId` into autoplay or prefetch.
- **Favorites vs title default:** favorites remain global config bias; a manual source pick on one title writes the title default and wins over favorites for that title until changed.
- **Language seam:** `mediaLanguageProfileFor` (via `playback-profile-context`) supplies audio/subtitle/quality for resolve, prefetch, cache keys, and mpv handoff. Anime audio intent uses `resolveAnimeAudioIntent` (`original`/`ja` → sub catalog, `en`/`dub` → dub catalog). Miruro walks its fallback audio when the requested one has no working server; that downgrade now emits an `audio:fallback` trace event (requested vs resolved) so the shell can surface it, rather than silently swapping a dub for a sub.
- **Prefetch/cache:** subtitle preference mismatch may soft-reuse prepared video; sub↔dub audio mode change is a hard miss and must re-resolve. Audio-mode switches invalidate episode caches but keep the title source default.
- **Tracks sub/dub rows:** only when provider trace emits `inventory:audio-modes` with both modes confirmed. Every anime-lane provider emits this where the episode catalog exposes the modes: AllManga, AnimeGG, HiAnime, KickAssAnime, and Miruro.

Source inventory and language normalization:

- Use `packages/providers/src/shared/source-inventory.ts` for stable source,
  stream, and variant IDs, quality normalization/ranking, source evidence, and
  stream-to-source/variant projection.
- Use `packages/providers/src/shared/hls-ladder.ts` (`expandHlsMasterInventory`) to
  expand lone HLS master playlists into ranked quality candidates for Tracks
  `/quality`. Wired for Miruro masters, AllManga `master.m3u8` links, Vidlink
  playlists and HiAnime ladders. The `auto` fallback row only exists for
  a fetched body that is not a master playlist (or a master with no variants) —
  HTTP statuses and transport failures throw `ProviderHttpError` instead, so a
  dead HLS host fails its candidate rather than attesting a stream mpv cannot
  open.
- Use strict ISO language fields for public stream/subtitle language data.
  Provider labels such as `Vietsub`, `H-SUB`, `HindiCast`, `FlowCast`, or
  site-specific server names belong in evidence/metadata, not in primary
  language fields.
- VidKing and Rivestream use the shared helpers for series/movie source
  inventory. AllManga keeps technical `Sub · Server · mode` labels; Miruro uses
  hybrid character-primary labels with `Sub/Dub · mode` detail.
- UI handoff rules live in
  [.docs/playback-source-inventory-contract.md](./playback-source-inventory-contract.md).

## Provider Types

### YouTube (`packages/providers/src/youtube`)

**The quality ceiling reaches mpv only if three things are right.** Verified
against mpv 0.41 over the real IPC socket:

- `ytdl` is a yes/no flag, `ytdl-format` is the selector. The persistent loadfile
  path assigned the selector to the flag; mpv answered `error: "success"` and
  ignored it, so a `height<=144` request played 720p.
- `script-opts` cannot be set per file. With `mpv-ytdlautoformat` installed it
  overrides Kunai's `ytdl-format` unless `ytdlautoformat-domains=` is in the
  launch args, so a persistent session always carries that guard — it may be
  handed a YouTube URL over IPC long after launch.
- `--ytdl=no` is process-wide and a later per-file `ytdl: "yes"` cannot lift it.
  A persistent session launched on an HLS stream therefore could not play
  YouTube at all afterwards; mpv reported the load as successful and produced no
  video. That flag is now one-shot only, and the persistent path disables ytdl
  per file instead.

**A failed metadata probe is classified, not swallowed.**
`classifyYoutubeMetadataFailure` (`youtube/metadata-failure.ts`) splits yt-dlp
stderr into terminal and transient. Terminal — private, deleted, members-only,
age-gated, geo-blocked — fails the lane closed with the real reason. Every
failure used to collapse into one retryable `parse-failed` while resolve still
returned `status: "resolved"` with the bare watch URL, so nothing fell back and
playback died inside mpv with no diagnosis near the cause. Transient failures
(network, 429, timeout) still resolve, because a flaky probe must not destroy a
working playback path. Those streams carry `metadataUnavailable: true`.
Unrecognized errors use the fixed `parse-failed` reason and omit extractor stderr,
which can contain signed URLs.

**A quality preference is a ceiling, not a wish.** `selectYoutubeQuality`
(`youtube/quality-selection.ts`) rounds _down_ to the highest rendition at or
below the requested height. The old selector did an exact label match and fell
back to `qualityLabels[0]` — a list sorted highest-first — so asking for 720p on
a video publishing only 1080p and 480p silently returned 1080p. When metadata is
unavailable the requested label builds height-filtered alternatives first. The
last fallback is yt-dlp's default, so this degraded path may exceed the preference;
it does not prove an available rendition or a strict bandwidth cap. Live playback
without a discovered format uses the default selector.

**A discovered quality row pins a format, not just a height.** Metadata schema v4
keeps each safe yt-dlp `format_id`, labels reported codec/FPS/average bitrate when
present, and deduplicates repeated IDs. Exact format IDs drive stream and variant
identity; labels are display only. Video-only formats select `ID+ba`, premerged
formats select `ID`, and unknown audio presence selects `ID+ba/ID`. No alternative
changes the video format. The audio paired by `ba` remains yt-dlp's choice, not a
reported audio-language or audio-bitrate selection. Reported bitrate is not a
measurement of the viewer's network or final merged bitrate.

Configured player clients appear as primary/fallback connections. They request
the same video and can expose different formats. Quality projection groups the
same format across those lanes, preferring the active connection for exact picks;
source-only switches retain that format when possible. mpv still performs the
playback check: metadata extraction and a watch URL are not stream proof.

**The Invidious registry lookup is bounded.** It was the only fetch on the search
path without its own timeout, so a hung registry stalled search before any
instance was tried. It now carries a short deadline and falls back to the last
known pool when the registry is slow or broken — an expired directory still
names instances that work. Instance order is left as the registry returns it
(`sort_by=type,health,api`), so the first entry is the healthiest; failures
rotate via cooldown rather than round-robin, which would spread load onto less
healthy instances.

Third lane provider for standalone videos, Shorts, playlists, and channels.

- **Search/browse:** Invidious primary with instance rotation; optional Piped fallback (`config.youtubeMetadata.pipedApiUrl`); tertiary `ytsearch:` via yt-dlp when both fail (a `type:short` query leads with yt-dlp instead, see below). Badges distinguish active live streams (`● LIVE`), premieres (`Upcoming`), archived streams (`Was Live`), Shorts, playlists, and channels.
- Search results preserve a `resultKind` of `video`, `short`, `playlist`, or
  `channel`; `liveStatus` separately identifies `live`, `upcoming`, and
  `post_live`. The browse UI labels these kinds before playback, so channels,
  playlists, Shorts, and live entries cannot be mistaken for ordinary videos.
  Invidious forks that omit a kind/status signal are labelled conservatively.
  Kind comes from the provider — `is_short` or a `/shorts/` URL — never from
  duration: YouTube raised the Shorts ceiling to three minutes in October 2024,
  so a length test both mislabels brief videos and misses long Shorts.
- `type:short` is YouTube-only and runs its own search rather than filtering one.
  `ytsearch:` excludes Shorts outright — a probe of `ytsearch12:cooking` returned
  twelve entries and not one carried a Shorts signal — so filtering that lane could
  only ever empty it and then fall through to a backend that was never asked for
  Shorts either. The Shorts lane instead asks yt-dlp for YouTube's own results page
  with `sp=EgIYAQ%3D%3D`, the filter YouTube itself uses, and reads the `/shorts/`
  URLs it returns. An empty answer from that lane is authoritative ("no Shorts"),
  not a dead lane to fall through. It never relabels an unclassified video as a
  Short, and is intentionally unsupported in TMDB and AniList modes, just like the
  other YouTube content shapes.
- **Detail/quality:** `yt-dlp -J` on cache miss (SQLite `youtube_metadata_cache`, 15-minute TTL). Resolve fails with `yt-dlp-missing` when yt-dlp is absent. Default height preference is **1080p** (`youtubeLanguageProfile.quality`); change under `/settings` → General → YouTube quality. Discovered formats use exact selectors. Without a discovered format, non-live playback uses `bv*[height<=?H]+ba/bv*[height<=?H]/bv*+ba/b/ba`: `bv*` permits premerged renditions and `<=?H` permits unknown heights. The final default fallback may exceed the preference; this is not a strict cap.
- **Playback:** single-lookup direct media when available — the first `yt-dlp -J` probe extracts direct video/audio URLs, sanitized headers, and `expire` timestamps (`packages/providers/src/youtube/direct-media.ts`), which `PlayerServiceImpl` and `VlcPlayerService` open directly (`--audio-files-append` / `:input-slave`) while excluding `googlevideo.com` from `ytdl_hook` (`--script-opts=ytdlautoformat-domains=,ytdl_hook-exclude=%19%%.googlevideo%.com/`). If a direct address is expired, missing, or fails to open (e.g. HTTP 403 after an IP change), the player silently falls back within the same start to the canonical `https://www.youtube.com/watch?v=ID` with mpv `--ytdl-format` and `--ytdl-raw-options` (`retry-sleep=http:exp=1:20`, live edge via `no-live-from-start=`, PO tokens). Live broadcasts apply a short-buffer demuxer profile (`demuxer-readahead-secs=10`, `demuxer-max-bytes=32MiB`, `cache-pause-wait=1`) at spawn **and** on every persistent loadfile replacement, and suppress `--start`, loadfile `start`, the resume prompt, and reconnect seeks. **No full video file is written for play** — only normalized metadata (bounded by URL `expire`) is cached in SQLite.
- **Subtitles:** Automatically attaches all human-authored tracks, the original language track (`-orig`), and user-configured language translations while filtering out machine-translation spam and `live_chat` JSON metadata.
- **Downloads:** explicit queue via `d` / download flows; yt-dlp writes `.mp4` to `downloadPath` (or OS default) with `-f` from the same format selector, `--merge-output-format mp4`, cookies/extractor args, and optional `--sponsorblock-remove`; live streams rejected at enqueue.
- **Process output is bounded:** metadata mode caps complete stdout/stderr payloads, while download progress mode caps each incomplete output line and retains only a bounded stderr tail. A malformed or stalled yt-dlp process is terminated instead of growing an unbounded in-memory progress buffer.
- **History:** persisted as `mediaKind: "video"`; resume/continue restores youtube shell mode; playlist rows label `#N`.
- **Share:** `kunai://` links use `cat=youtube:VIDEO_ID` and `kind=video`.
- **Settings:** `/settings` → Sources → YouTube section for Invidious instance, Piped URL, cookies, extractor args, PO token, SponsorBlock categories (`config.youtubeMetadata.*`). Rebinds provider without restart.
- **Extractor args are one `youtube:` prefix.** yt-dlp strips `IE_KEY:` exactly once and splits the rest on `;`, so `youtube:a=1;youtube:b=2` parses `b` as the key `youtube:b` and the value is never read. Everything that edits these args goes through the parse/serialize pair in `packages/providers/src/youtube/ytdl-options.ts`. The default asks for `visionos,web`, which answers about 2 s sooner than yt-dlp's own choice with the same top qualities (five videos, 2026-12-26, yt-dlp 2026.12.12). When those clients are refused, the lookup runs once more and yt-dlp chooses. A value the user sets is used as it is; HTTP 429 responses back off exponentially both inside yt-dlp (`--retry-sleep http:exp=1:20`) and across Kunai's metadata lookups (`packages/providers/src/youtube/rate-limit-backoff.ts`).
- **Diagnostics:** `/diagnostics` shows yt-dlp version and Invidious health (`youtube.ytdlp.probe`, `youtube.invidious.health` events).
- **Stats:** watch time aggregates under the `video` kind in `/stats`.
- **Dependencies:** `yt-dlp` required for playback and downloads; search can work via Invidious/Piped without it.
- **Age-restricted / members content & PO tokens:** configure `config.youtubeMetadata.cookiesFromBrowser`, `cookiesFile`, or `poToken` under `/settings` → Sources → YouTube.

## When A Browser-Requiring Source Can Become Browser-Less

Kunai ships no browser runtime, so this is a research question, not a fallback.
Do not assume every iframe or embed site can be converted into an HTTP-only
provider just because AllAnime can.

Move a provider away from Playwright only when research shows at least one of these is true:

- the page exposes a stable JSON or AJAX endpoint for servers or source links
- the embed URL can be derived deterministically without executing site JS
- the final stream request can be reproduced with normal headers and referers
- the remaining browser step is just a last-mile embed scrape, small enough to reproduce over plain HTTP

Keep Playwright when the real stream only appears after runtime JS, player boot code, anti-bot challenges, or click-driven state that cannot be reproduced cheaply and reliably over plain HTTP.

Providers must not import Playwright directly once runtime ports land. They should request a browser lease from the injected runtime port. The CLI or future daemon decides whether that runtime is available.

Provider-specific secret material belongs behind runtime ports, not in
`ProviderResolveInput`, and must never enter cache keys, mpv argv, support
bundles, or generic provider request state.

## Registration

- Implement provider module in `packages/providers/src/<provider>/direct.ts` implementing `CoreProviderModule`
- Define manifest in `packages/providers/src/<provider>/manifest.ts` using `defineProviderManifest`
- Export from `packages/providers/src/index.ts`
- Add one entry to `PROVIDER_ROSTER` in `packages/providers/src/roster.ts`. The app, the daily
  status sweep, the hotfix generator, and the docs all read that list
- Run `bun run providers:check <id>` and see it play a real frame
- The `ProviderRegistry` (engine compat wrapper) is built automatically from engine modules

No separate CLI adapter file is needed. The `createProviderFromModule()` factory in `apps/cli/src/services/providers/Provider.ts` creates the CLI `Provider` wrapper with `metadata`, `canHandle`, and optional `search`/`listEpisodes`; stream resolution runs through the engine path (`module.resolve(input, context)`), never through the wrapper.

## Workflow Reminder

Provider implementation is not the same thing as provider research.

Use:

- [.docs/provider-intake.md](./provider-intake.md) for the dossier-first research flow
- [.docs/provider-agent-workflow.md](./provider-agent-workflow.md) for repo-local agent instructions
- [.plans/provider-hardening.md](../.plans/provider-hardening.md) for the broader hardening roadmap
- `packages/providers/src/_template.ts` for the new-provider boilerplate

When the site behavior is unclear, gather evidence first and keep knowns vs unknowns separate.

Use `.reference/experiments/scratchpads/provider-*` as the research lab. The reports and probes there are evidence for dossiers and implementation handoffs, not production imports.

## Design Guidance

- If multiple providers need the same parsing, retry, or URL-construction behavior, extract it instead of copying it
- Keep provider files focused on provider-specific behavior; push shared mechanics into reusable helpers
- Preserve compatibility with provider overrides and existing registry contracts
- Providers handle provider-local mirror/source retries internally, but must emit trace events so diagnostics and UI can show what happened
- The global resolver handles provider-level fallback, ranking, cache reads/writes, health scoring, and user policy
- Providers emit cache policy and hints; they do not write SQLite, history, cache, health, or trace stores directly
- Providers receive runtime ports such as `fetch` or `browserLease`; they do not own environment-specific runtime setup

## Adding a New Provider (Current Pattern)

1. Copy `packages/providers/src/_template.ts` to `packages/providers/src/<provider>/direct.ts`
2. Define the manifest in `packages/providers/src/<provider>/manifest.ts` using `defineProviderManifest`
3. Implement `CoreProviderModule.resolve(input, context)` returning `ProviderResolveResult`
4. Export from `packages/providers/src/index.ts`
5. Add one entry to `PROVIDER_ROSTER` in `packages/providers/src/roster.ts`

Minimal shape (using shared helpers):

```ts
import {
  createProviderCachePolicy,
  createResolveTrace,
  createTraceStep,
  type CoreProviderModule,
} from "@kunai/core";
import type {
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
} from "@kunai/types";

import { createExhaustedResult, emitTraceEvent } from "../shared/resolve-helpers";

export const myProviderModule: CoreProviderModule = {
  providerId: "myprovider",
  manifest: myProviderManifest,
  async resolve(input, context) {
    // Validate input
    if (!input.allowedRuntimes.includes("direct-http")) {
      return createExhaustedResult(input, context, "myprovider", {
        code: "runtime-missing",
        message: "...",
        retryable: false,
      });
    }
    // ... fetch, parse, build StreamCandidate[], SubtitleCandidate[]
    // On success: return { providerId, streams, subtitles, trace, ... }
    // On failure: return createExhaustedResult(input, context, "myprovider", { code: "not-found", ... })
  },
};
```

If the provider has native search or episode listing, export standalone functions alongside the module. They get wired on the CLI `Provider` wrapper via `createProviderFromModule({ search, listEpisodes })`.

## AllManga / Ani-CLI Parity Policy

Dated incident history — NEED_CAPTCHA, the user-relay route, and the crypto
rotations — lives in
[provider-dossiers/allanime-parity-history.md](./provider-dossiers/allanime-parity-history.md).

`packages/providers/src/allmanga/api-client.ts` contains the crypto/decoder and GraphQL helpers shared by the `allmangaProviderModule`. The module itself (`allmanga/direct.ts`) implements `CoreProviderModule`.

- `packages/providers/src/allmanga/api-client.ts` should stay aligned with the specific ani-cli/AllManga-inspired behavior it implements unless Kunai deliberately chooses a different contract
- when AllAnime or AllManga breaks, compare against ani-cli **v4.x** before guessing at a fix — upstream deleted its AllAnime code in v5.0 (2026-08-01) and moved to anidb.app, so `master` and the pinned v5 checkout contain no mkissa logic to compare against; the live AllManga mkissa JS chunk is the current source of truth
- on this machine, the canonical local ani-cli checkout is `~/Projects/osc/ani-cli` (version pinned in `scripts/parity-references.json`)
- if ani-cli is also broken upstream, Kunai may carry a temporary local fix, but that divergence should be documented and easy to remove when parity can be restored
- this is a concrete API-client parity policy, not the default contract for every anime source
- when fixing this family of providers, check:
  - search GraphQL query shape
  - episode list query shape
  - episode source GET with persisted query + `aaReq` AES-256-GCM attestation — without this the API returns `AA_CRYPTO_MISSING`; a rotated key/epoch/build returns `AA_CRYPTO_STALE`/`AA_CRYPTO_INVALID`/`AA_CRYPTO_MISSING_BUILD`
  - dynamic key derivation (`getAllMangaCryptoMaterial`): bootstrap `GET /client-crypto/v1/bootstrap?buildId=<pinned>&k=k7` with HMAC `x-aa-boot`, then `key = deriveMaskKey(buildId) XOR partB` (see `packages/providers/src/allmanga/crypto.ts`). Bundled material is fallback only, and must be derived under the pinned profile
  - `aaReq` AES-256-GCM over `{v,ts,epoch,buildId,qh,k}` with IV `SHA-256(epoch:buildId:qh:ts:k)[0:12]`; send `x-build-id` on API GETs
  - `tobeparsed` AES-256-GCM decoding: base64(0x01 || iv12 || ct || tag16)
  - source-name inventory and ranking (`Default`, `Yt-mp4`, `S-mp4`, `Mp4`/mp4upload, `Luf-Mp4`, `Ak`; Filemoon removed upstream)
  - downstream link extraction from decoded source URLs — `Mp4` scrapes the embed HTML for `src: "…"` and plays with `Referer: https://www.mp4upload.com` plus mpv `--tls-verify=no`

### mkissa crypto rotations

**A rotation moves every derivation constant, not just the `buildId`.** The
140 -> 171 rotation (2026-09-16) changed `saltMul`, `saltAdd`, `fragMul`,
`fragAdd`, the boot prefix, the boot-token separator (`.` -> `/`), the order of
the boot-token parts, and all four mask fragments. A token built from the new
`buildId` with the old constants is rejected `invalid_boot_token`, so pinning
the number alone does not restore playback.

Everything that rotates therefore lives in one object,
`ALLMANGA_CRYPTO_PROFILE` in `packages/providers/src/allmanga/crypto.ts`.
Replace the whole object; never one field.

The endpoint distinguishes the two failures, and so does
`classifyAllMangaBootstrapFailure`:

| Response                             | Meaning                                                     |
| ------------------------------------ | ----------------------------------------------------------- |
| `404 {"error":"unknown_build_id"}`   | `build-rotated` — upstream dropped our build; re-extract    |
| `403 {"error":"invalid_boot_token"}` | `token-rejected` — constants drifted under a live build     |
| anything else                        | `unavailable` — upstream flake, bundled material is correct |

Upstream keeps a small window of recent builds addressable, but each build has
its own constants, so a neighbouring `buildId` is not a usable fallback.

To catch the next rotation before users do:

```sh
KUNAI_LIVE_ALLMANGA_ROTATION=1 bun run test:live:allmanga-rotation
```

It re-reads the buildId from the live bundle and asks the bootstrap endpoint to
accept a token built from the pinned profile. Only an HTTP 200 proves the whole
profile still derives. To re-extract after it fails, pull the crypto chunk
(the one containing `x-aa-boot`) from
`cdn.mkissa.net/all/mk/_app/immutable/chunks/`, decode its rotated string
table, and read the config object next to the `bootPrefix` literal.

## Capability Flags

The mp4upload TLS compatibility exception is scoped to the current file. Persistent
startup uses mpv's per-file command-line group; subsequent loads and same-stream
replays use file-local loadfile options. Leaving that file restores mpv's prior
configuration, including a user-selected TLS policy. Kunai does not force verification
on for other hosts or change the existing one-shot exception. A native mpv 0.41 Linux
test observes effective options at `file-loaded` with local transport substituted:
it proves option lifetime, not a live certificate attack or other platform behavior.

| Field                   | Meaning                                                                                                                                                                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mediaKinds: ["anime"]` | Puts the provider on the anime lane — `isAnimeProvider` is derived from this                                                                                                                                                                                                       |
| `mediaKinds: ["video"]` | Puts the provider on the YouTube lane                                                                                                                                                                                                                                              |
| `relayProfile`          | Declares the provider relayable; must also be registered in `apps/relay-server/src/provider-registry.ts`                                                                                                                                                                           |
| `capabilities`          | Provider capabilities the shell may reason about                                                                                                                                                                                                                                   |
| `runtimePorts`          | Runtime ports the module requests (relay fetch, auth, …)                                                                                                                                                                                                                           |
| `recommended`           | Surfaces the provider in recommended lists                                                                                                                                                                                                                                         |
| `aliases`               | Other names users know the site by, rendered as "Known as". Never the shared engine family: a name two providers share identifies neither (roster test: `provider-manifest-identity.test.ts`). Legacy **ids** are a separate mechanism, `packages/core/src/provider-id-aliases.ts` |
| `knownIssue`            | `{ since, summary }` — a dated fault from a maintainer audit. The provider picker shows it until this device records a successful resolve ([title-provider-health-and-cache-reset.md](./title-provider-health-and-cache-reset.md)). Remove it the day a probed stream decodes      |

## Active Beta Providers

Per-provider runtime detail lives in the dossiers, not here. This section keeps
only the contracts every provider must honour.

| Provider                | Dossier                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| VidLink                 | [vidlink.md](./provider-dossiers/vidlink.md)                                                                                  |
| Movy                    | [movy.md](./provider-dossiers/movy.md)                                                                                        |
| Rivestream              | [rivestream.md](./provider-dossiers/rivestream.md)                                                                            |
| Cineruv                 | [cineruv.md](./provider-dossiers/cineruv.md)                                                                                  |
| ModiPlay                | [modiplay.md](./provider-dossiers/modiplay.md)                                                                                |
| VidRock                 | [vidrock.md](./provider-dossiers/vidrock.md)                                                                                  |
| PunkFlix                | [punkflix.md](./provider-dossiers/punkflix.md)                                                                                |
| Vumeto                  | [vumeto.md](./provider-dossiers/vumeto.md)                                                                                    |
| Anime Salt              | [animesalt.md](./provider-dossiers/animesalt.md)                                                                              |
| Cyneva                  | [cyneva.md](./provider-dossiers/cyneva.md)                                                                                    |
| AnimeLok                | [animelok.md](./provider-dossiers/animelok.md)                                                                                |
| iMovies                 | [imovies.md](./provider-dossiers/imovies.md)                                                                                  |
| Kaizoku / Kaizoku Films | [kaizoku.md](./provider-dossiers/kaizoku.md)                                                                                  |
| PirateXPlay             | [piratexplay.md](./provider-dossiers/piratexplay.md)                                                                          |
| AniZone                 | [anizone.md](./provider-dossiers/anizone.md)                                                                                  |
| KOIanime                | [koianime.md](./provider-dossiers/koianime.md)                                                                                |
| AniLight                | [anilight.md](./provider-dossiers/anilight.md)                                                                                |
| Anidap                  | [anidap.md](./provider-dossiers/anidap.md)                                                                                    |
| HiAnime                 | [hianime.md](./provider-dossiers/hianime.md)                                                                                  |
| KickAssAnime            | [kickassanime.md](./provider-dossiers/kickassanime.md)                                                                        |
| AnimeGG                 | [animegg.md](./provider-dossiers/animegg.md)                                                                                  |
| Miruro                  | [miruro.md](./provider-dossiers/miruro.md)                                                                                    |
| AllManga / AllAnime     | [allmanga.md](./provider-dossiers/allmanga.md) · [allanime-parity-history.md](./provider-dossiers/allanime-parity-history.md) |
| YouTube                 | [youtube.md](./provider-dossiers/youtube.md)                                                                                  |

Cineby is not a production provider. The standalone Cineby and RGShows
research modules were removed. [Videasy](../.archive/docs/provider-dossiers/videasy.md) is retired.
The [Cineby](../.archive/docs/provider-dossiers/cineby.md) and
[Cineby Anime](../.archive/docs/provider-dossiers/cineby-anime.md) dossiers are research
material, not active contracts.

Active providers are the entries of `PROVIDER_ROSTER` in `packages/providers/src/roster.ts`;
`loadProductionProviderModules()` loads them. A module existing under `packages/providers/src/` does not make
it live. The [provider matrix](../apps/cli/test/live/provider-matrix-entries.ts) covers every registered ID.
Use its reachability results to diagnose resolution and HTTP failures. For playback evidence,
check the [mpv fixtures](../apps/cli/test/live/mpv-playback-fixtures.ts) and require a successful
decode of the requested frame count. Record a skipped player check as unverified.

`kaizoku` is the **default** anime provider (`animeProvider: "kaizoku"`,
`animeProviderPriority: ["hianime", "anizone", "kickassanime", "koianime", "anilight", "animelok", "piratexplay", "animesalt", "animegg", "anidap", "allanime", "miruro"]`,
provider-defaults revision 28). HiAnime and AniZone lead anime fallback. The first film and TV alternatives are VidRock, Kaizoku Films and Cineruv. Cyneva uses its TMDB proxy and
AnimeLok looks up a Ravok player by AniList episode. They share some upstream servers
with other providers. Custom orders and disabled providers remain in effect.

Automatic desktop starts share one deadline across retries. Balanced allows 36 seconds
and Fast allows 22. A Balanced player reporting incoming video data can spend the
remaining time waiting for progress. Expiration while resolving is a timeout, not a
catalog miss. Manual recovery and quality-first keep their existing budgets.

Revision 23 orders both lanes by whether a source's
video server sends faster than the picture plays, measured on 2026-12-26: a stream that
opens and then trickles is worse than one that takes longer to find. AniLight led from
revision 16 because it answers from every network, datacenters included, which HiAnime
does not; its server sent only 38 to 127 kB/s on four of
five titles. Captcha-gated AllAnime
and unreachable Miruro sit at the tail. The lead
originally moved off AniDB when anidb.app stopped
serving the old origin (HTTP 302 to an unrelated site, 2026-10-24), matching
ani-cli's earlier move to HiAnime (c99221d). The AniDB provider module was
removed; the MAL lookup for AniSkip still handles historic catalog IDs.
`normalizeRetiredProductionProviderFields` in `@kunai/config` maps any persisted
`anidb` lane selection to HiAnime, strips the id from priority and disable
lists, and drops title pins that still name it (without aliasing history ids).
Revision 8 migrates inherited revision-7 priorities and keeps deliberate
provider selections. Movy leads the series fallbacks and KickAssAnime leads the
anime fallbacks because the 2026-11-26 live runs resolved and streamed there.
Revision 12 moves an inherited AllManga slot to the end of the anime fallback
order: on 2026-11-28 the pinned build-193 profile still bootstrapped and the
catalog still loaded, but stream resolution stopped at a CAPTCHA before any
probed stream. A custom anime order is left alone.

Miruro's search goes through its own pipe (`search`, `q` + `type: "ANIME"`),
which relays AniList's catalog: results carry AniList and MAL ids exactly as the
AniList search service emits them, so history sees one title whichever path
found it, and AniSkip gets its MAL id without calling AniList. This matters
because AniList's API was disabled outright on 2026-09-10 while the pipe kept
answering. A null or empty pipe search falls through to the AniList catalog in
`searchTitles`, so either catalog alone is enough. Advanced (filtered) anime
searches and `/discover` still go to AniList directly.

Before accepting a candidate, the resolve issues one ranged GET of the selected
URL and rejects the server on 404/410/429/5xx — the pipe hands out a backend's
URL whether or not that backend is up (`pewe` served `hls.anidb.app` URLs
through AniDB's maintenance). 401/403 and network errors never reject: some
Miruro CDNs refuse Bun's fetch while mpv plays them, and offline must not read
as every server dead. The check never attests reachability.

429 was itself an exception here until 2026-09-12, when the release signoff's
anime lane resolved a `pewe` stream that answered 429 to mpv, to curl with the
stream's headers, and to curl with none. That is the evidence the rule above
demands — the stream does not play for anyone — so Miruro now matches the
resolve gate's policy that every 4xx is definitive, and 401/403 remain the
narrow exception because only Bun's fetch sees them.

A rejected backend is recorded against its server id (`pewe`, `moo` — sub and
dub share one) as a `server-error` through `context.endpointHealth`, and the
cycle is handed the same port, so a backend quarantined by the usual rules
(three consecutive failures on one title, or two titles) is skipped without a
request. The engine records nothing for `candidate-empty`, which is correct — an
episode a server lacks is not evidence against the server — so the definitive
status is recorded by Miruro itself, and never for a timeout or an aborted probe.

The probe does not ask `animegg.org` at all. Its `/play` endpoint, where every
`moo` stream starts, never answers Bun's fetch while curl and mpv get a 302 at
once, so each probe spent the full timeout to learn nothing. Measured on
2026-09-12 against the live pipe, a Miruro resolve went from ~4.3 s to ~2.3 s
from that alone, and ~1.1 s once `pewe` was quarantined.

Miruro's own single point of failure is `miruro.bz`/`.ru` — every one of its
backends is reached through it, so the providers behind it are the ones that
share none of that. KickAssAnime leads the anime fallbacks after the 2026-11-26 live runs resolved
and streamed on every run. AnimeGG follows: its independent catalog and stream
path returned four streams in the November 23 hosted sweep, but that resolve
took 21.9 seconds and missed the 12-second default attempt budget. Miruro
returned access refusals on that runner, and AllAnime had stale stream
authorization. KickAssAnime and AnimeGG each have their own
catalog, site and CDN. Both can match a title from another catalog and remember
the provider's ID on the title bridge. See
[the KickAssAnime dossier](./provider-dossiers/kickassanime.md) and
[the AnimeGG dossier](./provider-dossiers/animegg.md), both of which record why a
reachability probe cannot judge their streams.

KickAssAnime is also the first provider to serve **one file with several audio
renditions** — a dub is an `EXT-X-MEDIA` track inside the same master, not a
separate URL. The track is chosen by mpv's `--alang`, which is why
`toMpvLanguageToken` now maps Kunai's `sub`/`dub` modes onto real language
tokens (`dub` reached mpv verbatim before and matched nothing, so asking for a
dub silently played Japanese), and why `alang` is set per `loadfile` rather than
only at spawn. Its variant playlists are video-only, so that master is never
expanded into per-quality URLs.

The priority list is ordering, not an allowlist. `planProviderCandidates` falls
back through every registered anime module that health allows; the list only
decides the order. See
[the AllAnime parity history](./provider-dossiers/allanime-parity-history.md),
[the HiAnime dossier](./provider-dossiers/hianime.md), and
[the Miruro dossier](./provider-dossiers/miruro.md) for their network failure
modes.

A saved config holds whatever lane default was current when it was written, as
though it were a choice, because the whole merged config is written on every
save. `ConfigServiceImpl.load` keeps a table of every default a build may have
written (`INHERITED_ANIME_DEFAULTS`), each tied to the `providerDefaultsRevision`
it shipped under, and migrates a config only when its exact pair matches an entry
for its _own_ revision — then stamps the current revision. Any other anime setup
is left alone, and so is a choice made after a migration: a revision-1 user who
picks AniDB again holds the revision-0 pair, which is only inherited at
revision 0. Revision 1's list grew twice across stacked changes, so both of its
lists are in the table; that keeps the migration correct whichever of those
builds was released.

A future lane-default change must bump the revision **and** add the previous
default to the table — a bump alone stamps configs without changing them.

| ID              | Content Types | Runtime     | Module Location                                  |
| --------------- | ------------- | ----------- | ------------------------------------------------ |
| `vidlink`       | movie, series | direct-http | `packages/providers/src/vidlink/direct.ts`       |
| `rivestream`    | movie, series | direct-http | `packages/providers/src/rivestream/direct.ts`    |
| `movy`          | movie, series | direct-http | `packages/providers/src/movy/direct.ts`          |
| `vidrock`       | movie, series | direct-http | `packages/providers/src/vidrock/direct.ts`       |
| `cineruv`       | movie, series | direct-http | `packages/providers/src/cineruv/direct.ts`       |
| `modiplay`      | movie, series | direct-http | `packages/providers/src/modiplay/direct.ts`      |
| `punkflix`      | movie, series | direct-http | `packages/providers/src/punkflix/direct.ts`      |
| `kaizoku-films` | movie, series | direct-http | `packages/providers/src/kaizoku-films/direct.ts` |
| `vumeto`        | movie, series | direct-http | `packages/providers/src/vumeto/direct.ts`        |
| `animesalt`     | anime         | direct-http | `packages/providers/src/animesalt/direct.ts`     |
| `cyneva`        | movie, series | direct-http | `packages/providers/src/cyneva/direct.ts`        |
| `animelok`      | anime         | direct-http | `packages/providers/src/animelok/direct.ts`      |
| `imovies`       | movie, series | direct-http | `packages/providers/src/imovies/direct.ts`       |
| `kaizoku`       | anime         | direct-http | `packages/providers/src/kaizoku/direct.ts`       |
| `piratexplay`   | anime         | direct-http | `packages/providers/src/piratexplay/direct.ts`   |
| `anizone`       | anime         | direct-http | `packages/providers/src/anizone/direct.ts`       |
| `koianime`      | anime         | direct-http | `packages/providers/src/koianime/direct.ts`      |
| `animegg`       | anime         | direct-http | `packages/providers/src/animegg/direct.ts`       |
| `kickassanime`  | anime         | direct-http | `packages/providers/src/kickassanime/direct.ts`  |
| `allanime`      | anime         | direct-http | `packages/providers/src/allmanga/direct.ts`      |
| `hianime`       | anime         | direct-http | `packages/providers/src/hianime/direct.ts`       |
| `miruro`        | anime         | direct-http | `packages/providers/src/miruro/direct.ts`        |
| `anilight`      | anime         | direct-http | `packages/providers/src/anilight/direct.ts`      |
| `anidap`        | anime         | direct-http | `packages/providers/src/anidap/direct.ts`        |
| `youtube`       | video         | direct-http | `packages/providers/src/youtube/direct.ts`       |

### Anime catalog identity

Provider manifests expose `catalogIdentity` (`provider-native` | `anilist` | `tmdb`) via `resolveProviderCatalogIdentity()` in `@kunai/core`.

- **KickAssAnime (`kickassanime`)** — `provider-native`. Slugs are
  `name-<4 hex>` (`sousou-no-frieren-2d15`), and only that shape is accepted as a native id, so an
  AniList id or another site's slug is never sent as one. A title from any other catalog is matched
  by name and year — exactly one hit, or the provider steps aside — and the slug is then stored
  through `context.titleBridge` against the AniList id, so later plays ask nothing.
- **AniDB (`anidb`)** — **removed** (2026-10-24 retired, module since deleted). The
  AniSkip MAL lookup helper (`packages/providers/src/shared/anidb-identity.ts`) and the retired-id
  config migration remain; historic `providerNativeIds` stay readable. See
  [anidb-runtime-contract.md](../.archive/docs/provider-dossiers/anidb-runtime-contract.md).
- **AllAnime (`allanime`)** — `provider-native`, registered as a fallback and
  manually selectable. AniList-backed discovery
  results are remapped to opaque AllAnime show ids before resolve; `externalIds.anilistId` is
  preserved on merge. An AllAnime lookup may populate only `providerNativeIds.allanime`.
- **Miruro** — `anilist`. Discovery ids stay numeric AniList ids; no AllManga Tier-1 remapping runs.
- **HiAnime (`hianime`)** — `provider-native`. Native
  ids are `slug-positiveNumericSuffix` (same shape
  as AniDB); discovery searches by title and remaps to the matched slug.
  A HiAnime lookup populates only `providerNativeIds.hianime`.
- **AllAnime and Miruro episode numbering** — when a request carries both a
  season-relative `episode` and `absoluteEpisode`, their APIs receive the
  season-relative value. Absolute numbering is used only for an absolute-only
  request. AniDB's former catalog-proven routing policy is recorded in
  [its runtime contract](../.archive/docs/provider-dossiers/anidb-runtime-contract.md).
- **AllAnime provider-native episode identity** — episode catalog rows remain
  1-based in Kunai, but each row carries its exact AllAnime string (including
  `0`, duplicate values, and `OVA` / `SP` labels) through the CLI catalog
  adapter into `EpisodeIdentity.providerEpisodeIdentity`. AllAnime uses that
  string only while it still belongs to the active catalog; requests without a
  provider catalog selection retain the season-relative / absolute numeric
  fallback. If an explicit AllAnime identity has disappeared from the current
  AllAnime catalog, resolution fails closed instead of selecting by UI index.
  The string is opaque: cache and work keys do not trim, case-fold,
  or otherwise normalize it. Active episode selection, source preference,
  prefetch/recent-stream reuse, cache invalidation, queued downloads, offline
  artifact admission, and local playback retain the same identity so an older
  row at the same UI index cannot supply the wrong stream.
- **HiAnime provider-native episode identity** — each row carries the opaque
  servers-API `episodeId` (`data-id`) in `EpisodeIdentity.providerEpisodeIdentity`.
  Resolve uses it only while it still belongs to the active catalog and fails
  closed otherwise, mirroring the AllAnime contract above. Numbering follows
  the same season-relative-first rule as AllAnime/Miruro via the shared
  `selectProviderEpisodeNumber` helper.

A catalog's own id space is numeric, so a non-numeric id is never accepted into the `anilistId` or
`tmdbId` slot even when the active provider declares that catalog identity.

### Season→entry resolution (#266)

Providers must not be asked for "season N of <title>" — the season the user
picked _is_ a catalog entry, and resolving it by title ordinal fails on
arc-named seasons (AniDB's `Entertainment District Arc`) and mis-counts
continuations (AoT's `Season 3 Part 2` is not season 4). The contract:

- `TitleIdentity.relations` carries prequel/sequel edges (AniList `relations`,
  corroborated by AniDB `Sequel` links) and `aliases` carries the known names.
- `resolveSeasonEntryId` in `apps/cli/src/domain/catalog/season-entry-resolution.ts`
  walks the graph: prequel chain to the franchise root, then forward over
  sequel edges — counting only real seasons. Movies/OVAs are traversed but not
  counted; `Part N`/`Cour N`/`第Nクール` titles are continuations and extend the
  current season. Any ambiguity (branching sequels, multiple prequels, a cycle)
  returns `undefined` — the caller fails closed, never guesses by title match.

Per-adapter verdicts: **allmanga** — same contract when its
entry mapping lands; **miruro** — already AniList-keyed, nothing needed;
**hianime** — episode catalogs are season-flat, verdict: not applicable;
**vidlink/youtube** — TMDB/movie lanes, not applicable; the retired videasy adapter is no longer applicable either.

### Title identity persistence contract

History and continuation use **canonical catalog ids** as the merge key (`anilistId` for anime, `tmdb:…` for series/movie) via `resolveCanonicalCatalogTitleId()` / `resolvePersistedHistoryTitle()` in `@kunai/core`.

- **`externalIds.providerNativeIds`** — per-provider opaque show ids (e.g. AllAnime `bxCKT…`) stored in `history_progress.external_ids_json`. Written on playback upsert and backfilled immediately after anime remap (`persistProviderNativeMapping`).
- **Read path** — `HistoryRepository.getLatestForTitleIdentity()` tries the canonical id first, then falls back to the session opaque id for legacy rows.
- **AllAnime bridge** — `resolveAllMangaShowId` reads `providerNativeIds.allanime`, then the durable SQLite `provider_title_bridge` cache (TTL class `provider-metadata`), then in-process search bridge. Bridge results are persisted to both history metadata and the cache adapter injected through `ProviderRuntimeContext.titleBridge`. Numeric catalog ids fail closed when no native mapping is available: a confirmed miss is `unsupported-title`, while an unchecked bridge caused by search transport failure stays a retryable `network-error`; neither value is sent to the provider-native show catalog.
- **Legacy repair** — `HistoryIdentityConsolidator` runs once at CLI bootstrap (catalog-proof rows only; set `KUNAI_HISTORY_IDENTITY_DRY_RUN=1` to log without writing). Continue-watching dedupes display rows by catalog id without DB writes.

### Episode metadata ownership

Default hot path prefers provider-native episode titles:

- **Miruro** — pipe `episodes` entries (title, description, image, airDate). When ≥80% of catalog episodes have titles after merge, AniList/Jikan enrichment is skipped.
- **AllAnime** — resolve-time `tobeparsed` `episodeInfo` seeds a per-show cache; `listEpisodes` uses seeded metadata when coverage is sufficient, otherwise falls back to AniList/Jikan via `fetchAnimeEpisodeMetadataByNumber` (deprecated for default hot path, kept for sparse catalogs). Filler and recap marks do not come from here: `EpisodeMarksService` looks them up for every source.

All active providers implement `CoreProviderModule` with `resolve(input, context) → ProviderResolveResult`. Resolution flows through `ProviderEngine` which handles retry, timeout, and fallback. Candidate providers can live in `packages/providers` or `.reference/experiments`, but they do not join `PROVIDER_ROSTER` until they pass the quality gate.

`vidking` remains a recognized legacy id only so persisted config can be migrated off the retired `videasy` adapter; it is not selectable.

Legacy Playwright providers live under `.archive/legacy/apps/cli/src/providers/` as reference-only code.
For current beta publish scope, Playwright is not a required runtime dependency.

## Provider DNS (DNS-over-HTTPS)

Some ISP resolvers sinkhole provider frontends and APIs (verified 2026-11-25:
`scrapper.rivestream.app` resolved to a blackhole on the system resolver and
answered 200 through DoH on the same network). A poisoned connection hangs into
the provider's own attempt timeout instead of failing, so "retry on error"
never helps; the name has to resolve correctly the first time.

- **One resolver per session**, `createDohResolver` in
  `packages/core/src/doh-resolver.ts`, built by
  `createProviderDnsResolver` in `apps/cli/src/container/bootstrap-providers.ts`
  and gated on the live `providerDns` setting (default `doh`) plus
  `KUNAI_DOH_DISABLE=1`. It queries Cloudflare's IP-literal endpoints
  (`1.1.1.1`, then `1.0.0.1`), caches answers for their TTL (30 s to 10 min),
  shares concurrent lookups, and opens a 10-minute breaker after two
  unreachable lookups so a network that blocks 1.1.1.1 pays one bounded query,
  not one per request. `null` always means "use system DNS".
- **Metadata only.** `createRelayFetchPort` routes provider `fetch` through
  `createDohFetch` (`packages/relay/src/doh-transport.ts`): pinned dial of the
  DoH answer with TLS verified against the original hostname, redirects
  followed hop by hop, `Content-Encoding` decoded. Reads ask for packed pages,
  keep their connection for 15 s, and open a second connection when the first
  stays quiet (`firstAnswer` in `packages/core/src/first-answer.ts`). A request
  already pinned to an address keeps its `tls.serverName`. IP literals, `localhost`,
  single-label and private-suffix names, proxied requests, NXDOMAIN, and public
  names answering with private addresses all go to native fetch unchanged.
- **Probes never use DoH.** The player resolves media hosts with system DNS, so
  the port's `probeFetch` does too and `verifyCandidateStream` probes with it.
  A probe that resolved through DoH could approve a stream mpv cannot reach.
- **Checks overlap, and never repeat a read.** `selectVerifiedStream` starts the
  next check when one takes over 1.5 s. A playlist a source read for its
  qualities is handed to the check once (`playlists-just-read.ts`); the video
  itself is always fetched. `firstThenSoon` waits 0.8 s more for a source's
  other servers once one has answered.
- **curl-impersonate** callers add `curlResolveArgs(url)`: `--resolve` with the
  shared answer, or nothing. `--doh-url` was rejected because curl does not fall
  back to system DNS when the DoH endpoint is blocked.

## User-installed Stremio addons

A user can add Stremio addons as extra movie and series providers. They are the
one kind of provider module that does not come from this repository:
`loadProductionProviderModules()` appends one module per stored manifest URL
after the bundled roster, and `syncStremioAddons` keeps the running engine and
registry in sync when addons are enabled, disabled, added, or removed without a
restart. All addon streams for desktop mpv and VLC route through Kunai's
loopback `StreamGateway` (`addon-stream-relay.ts`) so redirecting files and HLS
playlists play safely. Rules, limits and lifecycle are in
[features/stremio-addons.md](./features/stremio-addons.md).

## User Overrides

There are none. A `providers.json` override file was documented here with a
worked example, but no code ever read it — writing that file did nothing, and
the example named providers (`cineby`, `vidking`) that are quarantined or
aliased today. The reserved path was removed along with this section rather
than left as a declaration with no reader.

Provider base domains are compiled in; change one by editing its manifest under
`packages/providers/src/allmanga/manifest.ts` and rebuilding. A user-owned relay
(`providerRelay.baseUrl`) is the supported way to reach a provider from a
different network path.
