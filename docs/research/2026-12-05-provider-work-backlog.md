---
status: draft
lastReviewed: "2026-12-05"
audience: agents
---

# Provider work backlog (2026-12-05)

Agent-facing. Not a user page. `apps/docs/source.config.ts` publishes only
`docs/users/**` and `docs/developer/**`, so this file stays off the docs site.

Read against `45e9123b0` (`t3/provider-work-backlog`). Claims below were checked
in that tree. Older notes that disagree with the code are called out as stale.
`.reference/` is not in the working tree; the latency bench and the June lane
plan were read from the same commit via `git show HEAD:.reference/...` and
`git show HEAD:.archive/plans/...`.

Production roster is 16 modules
(`apps/cli/src/container/bootstrap-providers.ts`,
`loadProductionProviderModules`): videasy, vidlink, vidrock, rivestream, movy,
vidbolt, filesun, hianime, miruro, animegg, kickassanime, anilight, anidap,
animeparadise, allanime (module directory `allmanga`), youtube.

## Do not redo

These are already in the tree. The Nov 25 performance review and the resolve
hardening handoff still describe some of them as open.

| Claim in an older note | Current code |
| --- | --- |
| Title-health suggestion is discarded (`void input.suggestion`) | `ProviderCandidatePlanner.ts` promotes `suggestedProviderId` when it is in the fallback list |
| A `down` primary is never tried | The same planner appends a `down` primary last, so a later success can heal it |
| `medianResolveMs` is never read | `provider-ordering.ts` tie-breaks equal health by `stored.medianResolveMs` |
| Cache reads abort the resolve | `PlaybackResolveService` degrades a cache fault to a live resolve |
| Cancelled cache probe deletes the entry | Abort returns `checked: false`; callers keep the entry |
| `candidate-parse` is never endpoint evidence | `provider-cycle-engine.ts` maps parse, 5xx, and endpoint-scoped blocks to `server-error` |
| Corrupt `checkedAt` pins `down` forever | Unparseable timestamps age as `Infinity` and fail open |
| `listEpisodes` drops AniList / TMDB identity | `ProviderRegistry.ts` builds the title with `titleToCoreIdentity` and passes audio/subtitle preference |
| Status board misses new providers | `bootstrap-providers.test.ts` pins sweep `PROBES` to the 16-id roster |
| Cross-provider hedge is unwired | `provider-resolve-budget-policy.ts`: 2.5s `fast`, 5s `balanced`, off for `quality-first` |

## P0

### 1. Write `resolveMs`, or latency ordering stays a no-op

`orderProviderCandidates` sorts fallbacks by health, then by
`medianResolveMs`, then by configured order. Nothing ever sets
`ProviderHealthDelta.resolveMs`.

- Every production `healthDelta` in `packages/providers/src` is
  `{ providerId, outcome, at }`. A repo search for `resolveMs` under that tree
  returns no hits.
- The engine timeout result
  (`packages/core/src/provider-engine.ts`, `createTimeoutResolveResult`) omits
  it too.
- The same file already computes `elapsedMs(startedAt, finishedAt)` for
  `provider-attempt-succeeded` / `provider-attempt-failed` observer events, then
  returns the provider result unchanged. The duration is thrown away before
  `persistProviderHealthDelta`.
- `computeProviderHealthUpdate` assigns `medianResolveMs: delta.resolveMs`.
  With `resolveMs` absent, every successful or failed attempt writes
  `undefined` over the field. It is also a last-sample overwrite, not a median
  or EWMA. `recentFailureRate` in the same function already uses an EWMA
  (`FAILURE_RATE_DECAY` 0.7 / `FAILURE_RATE_STEP` 0.3). Match that shape.

Do this in the engine, once, when an attempt finishes. Do not ask each adapter
to remember a timer.

**Depends on:** nothing.

**Files:** `packages/core/src/provider-engine.ts`,
`apps/cli/src/services/playback/provider-health-observation.ts`,
`packages/types/src/index.ts` (`ProviderHealthDelta.resolveMs` already exists).

**Tests:** `apps/cli/test/unit/services/playback/provider-health-observation.test.ts`
(today asserts a caller-supplied `1234`),
`apps/cli/test/unit/services/playback/provider-ordering.test.ts`,
`packages/core/test/core.test.ts`. Add one test that a resolved attempt
persists a finite `medianResolveMs` without the adapter setting `resolveMs`,
and one that a missing sample does not wipe a stored value.

**Unknown:** no production p50 exists until this lands. Do not tune hedge
delays from the May 2026 VidKing numbers in the reference bench.

### 2. Make the live evidence matrix match the roster it claims to cover

`apps/cli/test/live/README.md` says `bun run test:live:matrix` covers every
provider `loadProductionProviderModules()` registers. `MATRIX` in
`apps/cli/test/live/provider-matrix.smoke.ts` has seven rows: videasy,
rivestream, vidlink, vidrock, allanime, miruro, youtube.

Missing from the matrix, present in the roster and in
`apps/cli/package.json` `test:live:providers`: movy, vidbolt, filesun, hianime,
animegg, kickassanime, anilight, anidap, animeparadise. Focused smokes already
exist (`movy-inception.smoke.ts`, `hianime-naruto.smoke.ts`,
`animegg-naruto.smoke.ts`, `kickassanime-naruto.smoke.ts`,
`provider-batch1.smoke.ts` for vidbolt, filesun, anilight, anidap,
animeparadise). They are not rows, so a green matrix cannot see them.

The status sweep does not have this hole.
`packages/providers/scripts/provider-status-sweep.ts` `PROBES` lists all 16,
and `apps/cli/test/unit/container/bootstrap-providers.test.ts` fails if a
registered id has no probe. The matrix has no equivalent pin, which is how it
drifted after the sweep was fixed (the sweep test comment records an earlier
8-of-12 miss).

Playback evidence is a second gap inside the seven rows. `evidence` is
`"playback"` only when `KUNAI_MATRIX_PLAYBACK=1` and the row has
`playbackCommand`. allanime and miruro have none, so a playback-mode matrix
still records reachability for the anime default's two oldest rows. Decode
smokes today are videasy, rivestream, vidlink, vidrock, youtube
(`apps/cli/test/live/mpv-playback.smoke.ts`).

**Work:** add the nine rows from the existing smokes, pin `MATRIX` provider ids
to the production roster the way the sweep is pinned, and correct the README
sentence that claims this already happened. Keep decode opt-in. A row without
a decode fixture must keep `evidence: "reachability"`.

**Depends on:** nothing. Independent of P0.1.

**Files:** `apps/cli/test/live/provider-matrix.smoke.ts`,
`apps/cli/test/live/README.md`,
`apps/cli/test/unit/container/bootstrap-providers.test.ts` (or a sibling unit
test that imports the matrix list),
`apps/cli/test/unit/live/provider-matrix-report.test.ts`.

**Tests / workflows:** `bun run test:live:matrix` (manual;
`.github/workflows/provider-matrix.yml` is not a PR gate),
`bun run test:live:providers`,
`.github/workflows/provider-status-sweep.yml`. There is no benchmark suite in
the production tree (no `*bench*` file). The old harness is
`.reference/experiments/scratchpads/provider-latency-bench.ts` at `45e9123b0`,
and its reports were gitignored. Do not treat it as a current gate.

## P1

### 3. Hedge inside `runProviderCycle` for independent mirrors

Cross-provider hedge is on. Intra-provider hedge is not. `runProviderCycle`
accepts `hedgeDelayMs` and delegates to `runProviderCycleRaced`
(`packages/core/src/provider-cycle-engine.ts`). No file under
`packages/providers/src` passes `hedgeDelayMs`. Call sites are sequential:
videasy (`direct.ts` around the three `runProviderCycle` calls), rivestream,
miruro, movy, allmanga.

Videasy's own comment on `tryVidkingServer` says the cycle probes servers one
at a time. That is the long tail the resolve handoff called out. A session
guard (`candidate-blocked` plus `isVideasySessionGuardMessage`) aborts the
cycle; racing those servers can trip the guard faster. Do not hedge Videasy
until a test shows a session-guard failure still stops the race and does not
multiply token burns.

Start with rivestream and movy, whose candidates are separate backends behind
the shared gate. Pass a delay that is a fraction of the clamped candidate
timeout, not a new magic number copied from the 2.5s/5s cross-provider hedge,
until P0.1 has data.

The resolve gate itself is still a serial walk: `direct-stream-source.ts`
probes up to `RESOLVE_GATE_MAX_PROBES` (3) candidates one after another.
`resolve-gate.ts` sizes the budget so each candidate can afford two probe
attempts. Parallel probes would spend the same budget on more sockets and
change refusal accounting. Leave that until the cycle hedge is measured.

**Depends on:** P0.1 for tuning. The first rivestream/movy hedge can land with
a conservative delay before any p50 exists.

**Files:** `packages/providers/src/rivestream/direct.ts`,
`packages/providers/src/movy/direct.ts`,
`packages/core/src/provider-cycle-engine.ts`,
`packages/providers/src/videasy/direct.ts` (do not hedge yet).

**Tests:** `packages/core/test/provider-cycle-racing.test.ts` (mechanism),
provider direct tests for the two call sites. No bench. Live check is
`bun run test:live:rivestream` and `bun run test:live:movy`.

**Unknown:** whether a Videasy session-guard response is per-request or
per-token. Do not guess.

### 4. Work-lane policy is a label

`ResolveBudgetLane` is `"user-blocking" | "near-need" | "background" |
"manual-diagnostic"` (`ResolveWorkLedger.ts`). Call sites set it
(`playback-stream-acquire.ts` user-blocking, `playback-stream-prepare.ts`
near-need, downloads and availability refresh background). The ledger stores
`initiatingBudgetLane` and `joinedBudgetLanes`. Nothing reads the lane to pick
a timeout, a concurrency cap, a freshness rule, or a cancel rule.

Freshness is chosen only from `preferFreshStream` / `forceHealthCheck`
(`freshnessPolicyForInput` in `PlaybackResolveWorkService.ts`). Engine
timeouts and the cross-provider hedge come from the user's `startupPriority`
(`provider-resolve-budget-policy.ts`), so a background download and a
foreground play share one budget.

`VideasyLazySourceProbeService` still uses `DEFAULT_PROBE_CONCURRENCY = 2`.
The options field can override it; nothing does.

The June plan
(`.archive/plans/architecture-improvement-2026-06-22/004-provider-work-lane-policy.md`
at this commit) is marked implemented and names
`apps/cli/src/services/playback/provider-work-lane-policy.ts`. That file is
not in the tree. The follow-up it left (`KUNAI_PROVIDER_PROBE_CONCURRENCY`,
diagnostics that show the lane) was never started, and the policy table it
described is absent.

This is a different "lane" from anime / series / youtube. Those content lanes
are real: `apps/cli/src/domain/provider-lane.ts`.

**Work:** one table mapping `ResolveIntentKind` to timeout, concurrency,
freshness, and whether the work may be cancelled when the last consumer
leaves. Thread it into the work service and the Videasy phase-B probe. Do not
add an env knob until the table exists.

**Depends on:** none for the table. Do not couple it to P0.1.

**Files:** `apps/cli/src/services/playback/PlaybackResolveWorkService.ts`,
`ResolveWorkLedger.ts`, `VideasyLazySourceProbeService.ts`, new
`provider-work-lane-policy.ts` next to them.

**Tests:** there is no `provider-work-lane-policy.test.ts`. Add the mapping
tests the June plan named. Existing ledger tests must keep join behaviour.

**Unknown:** whether background work should use a shorter attempt timeout than
`startupPriority`, or only a lower concurrency. The product difference is the
point of the table; pick it in the table, not at each call site.

### 5. Invalidate caches when a hotfix changes what they were keyed against

Episode playback invalidation works. `invalidateEpisodePlaybackCaches`
deletes the resolve key and the inventory key, and the comment records why the
provider manifest must be passed (anime providers that omit `season` otherwise
miss the row). Dead-stream playback re-enters with `blockedStreamUrls`.
`applyUserProviderSwitch` invalidates the from/to providers for that episode.
`SourceInventoryService.delete` also drops the legacy `vidking` row when the
id is `videasy`. `invalidateVideasyProviderCaches` runs on app-id migration
and explicit reset; it clears the whole stream cache plus both inventory ids.

What a hotfix does not do:

- `setActiveProviderHotfixManifest` (`provider-hotfix-manifest.ts`,
  `run-providers-command.ts`) installs the manifest and reloads priority. It
  does not touch stream cache, source inventory, or `provider_cache`.
- `ProviderCachePort` is read/write only (`packages/types/src/index.ts`).
  `ProviderCacheRepository.delete` exists and is not on the port. There is no
  delete-by-namespace.
- Process-global `TTLCache`s ignore manifest revision: Videasy wings seed
  (30s) and host caches, Miruro episode (30 min) and source (5 min), AllManga
  source (5 min) and show catalog, HiAnime episode/show memory caches
  (`packages/providers/src/**`). They outlive `providers update` until TTL or
  process exit.
- Persistent readers are Miruro episode catalogs (TTL from air dates, so a
  finished show can sit for a long time), VidLink `vidlink:enc-dec` (30 min;
  the key includes the override base, so a host change misses rather than
  hits), and Stremio addon manifest / IMDb rows. Rivestream does not use
  `context.cache`.

Stream resolve rows expire in 5 minutes (`packages/storage/src/ttl.ts`,
`stream-manifest`). That bounds a stale URL. It does not bound a Miruro
catalog row or an in-memory source list minted against the previous mirror.

**Work:** on manifest revision change, drop in-memory provider TTL caches and
delete `provider_cache` rows whose namespace is affected. Do not `cacheStore.clear()`
for every provider the way the Videasy app-id path clears every stream. Add
`delete` (and a namespace purge) to `ProviderCachePort`, implemented by the
repository method that already exists.

**Depends on:** do this before relying on a hotfix to ship rotated AllManga
constants or a new Miruro pipe host. Otherwise the next resolve can replay the
pre-hotfix body.

**Files:** `packages/types/src/index.ts`,
`apps/cli/src/services/providers/provider-cache-port.ts`,
`packages/storage/src/repositories/provider-cache.ts`,
`apps/cli/src/services/providers/provider-hotfix-manifest.ts`,
`packages/providers/src/shared/provider-cache.ts`,
`apps/cli/src/app/playback/videasy-cache-invalidation.ts` (precedent, too coarse
to copy wholesale).

**Tests:** `apps/cli/test/unit/services/providers/provider-cache-port.test.ts`,
`apps/cli/test/unit/services/providers/provider-hotfix-manifest.test.ts`,
`packages/providers/test/provider-cache.test.ts`.

### 6. Hotfix lane priority cannot demote the lead, and movie/series collapse

`mergeLanePriority` (`provider-hotfix-manifest.ts`) keeps `userOrder[0]` ahead
of the manifest order unless that id is disabled. A signed "this default is
captcha-blocked, try the next one first" cannot move `animeProvider` or
`provider`. `disabled: true` removes the provider from the lane entirely.

User config has one series list (`provider` + `providerPriority` in
`packages/config/src/defaults.ts`). The manifest has `series` and `movie`.
Apply uses `lanePriorities.series ?? lanePriorities.movie`. A movie-only
reorder becomes the series order. If both are set, `movie` is ignored.

Content-lane defaults are already a deliberate order, not an allowlist
(`defaults.ts` revision 12): series lead vidlink, then movy, rivestream,
vidrock, videasy, vidbolt, filesun. Anime lead hianime, then kickassanime,
animegg, miruro, anilight, anidap, animeparadise, allanime. AllAnime stays in
the automatic list, last, because stream resolution stops at CAPTCHA. The
changelog line that says it was removed from automatic fallback and left
manually selectable is stale relative to this array.

**Work:** decide whether a manifest may demote the configured lead without
disabling it, and whether movie and series are allowed to diverge. If they
may not, stop accepting a `movie` order that silently drives series. If they
may, the user list has to split; that is a config migration, not a one-line
merge change.

**Depends on:** that product choice. The code change is small once the choice
is made. P1.5 should land first if the choice is "ship the new order as a
hotfix", or the old catalog/crypto body survives the publish.

**Files:** `apps/cli/src/services/providers/provider-hotfix-manifest.ts`,
`packages/config/src/defaults.ts`,
`apps/cli/src/domain/provider-lane.ts`,
`packages/providers/test/manifest-bundle.test.ts`.

**Unknown:** whether any published manifest already sets both `series` and
`movie`. This research did not fetch the pinned URL.

### 7. Recover AllManga from the red crypto canary, as data

`.plans/provider-playback-resilience.md` records
`.github/workflows/allmanga-crypto-canary.yml` red since 2026-11-23 (`#724`,
`build-id-rotated`). Defaults revision 12 already put `allanime` last for that
reason. `getProviderCryptoOverride` in `packages/providers/src/allmanga/crypto.ts`
is the data path (query hash, bootstrap URL, content lane). Install-time
validation already rejects an incomplete `buildId` override
(`provider-hotfix-manifest.ts`).

**Depends on:** confirm the canary is still that failure before rotating
constants. Then P1.5, so a cached bootstrap cannot mask the new profile.

**Tests:** `bun run test:live:allmanga-crypto`,
`apps/cli/test/live/allmanga-crypto-freshness.smoke.ts`,
`packages/providers/test/allmanga.test.ts`.

## P2

### 8. Calibrate the 2.5s / 5s hedge after P0.1

`resolveProviderHedgeDelayMs` is reasoned, not measured. The handoff says the
right delay is about the primary's p50, and
`provider.resolve.hedge-outcome` is the event to watch
(`PlaybackResolveCoordinator.ts` records `hedgeDelayMs`). There is no
production bench. The May 2026 reference bench measured VidKing resolve at
roughly 0.6–1.2s and a bad exhaust path at 37.7s
(`.reference/experiments/scratchpads/PROVIDER_LATENCY_BENCH.md` at this
commit). Those providers and hosts are not the current roster. Do not copy
the numbers into the policy.

**Depends on:** P0.1, then a sample of real `medianResolveMs` or hedge-outcome
events. P1.3 should land before anyone retunes Videasy.

### 9. `subtitleSuccessRate` and `streamSurvivalRate` are unread

`computeProviderHealthUpdate` hardcodes both to `undefined`. Nothing else in
`apps/cli/src` or `packages/*/src` reads them. Either record survival from the
mpv session after playback, or delete the fields so health rows stop carrying
signals with no consumer. Deleting is the smaller change. Recording is only
worth it if a later ranker will use it.

**Depends on:** not on P0.1. Do not block the latency work on this.

### 10. Down fallbacks still wait out the TTL

A `down` provider is not fallback-eligible for 4 hours (`DOWN_TO_DEGRADED_MS`
in `provider-health-policy.ts`), then degraded, then healthy at 8 hours.
The selected provider is now tried last when it is down, so the primary can
heal. Other down providers cannot, because they are removed from the candidate
list. The shadow-probe selector was removed on purpose (dead code, resolve
handoff). Reintroduce a probe only as a hedge candidate that is never the
winner, at most one per resolve, inside the existing deadline.

**Depends on:** P0.1 is useful so a recovered provider also earns a latency
sample. Not required.

### 11. Leave the resolve-gate exemptions until a live measurement exists

`packages/providers/test/provider-resolve-gate-coverage.test.ts` exempts
youtube (no direct URL), miruro (candidate budget cannot contain a 2.1–2.9s
three-hop probe; mirrors were Cloudflare-challenged), animegg (CDN returns
500 to non-player GETs while mpv plays), hianime (master probe is fused into
ladder expansion). `.plans/provider-playback-resilience.md` says not to raise
Miruro's budget blind. That instruction still holds.

**Depends on:** a network where Miruro's pipe answers. Unknown whether that
is true on 2026-12-05. This pass did not hit the network.

### 12. Per-provider debt that is still code, not ordering

| Provider | Debt | Where |
| --- | --- | --- |
| videasy | AES-GCM `wings-tejo` throws `"AES-GCM path not implemented"`. Sequential server walk. `videasy.to` treated as rotted; kept last in the series order on purpose | `packages/providers/src/videasy/direct.ts` |
| allanime | CAPTCHA before a probed stream. Crypto override path exists; canary was red | `allmanga/direct.ts`, `allmanga/crypto.ts`, P1.7 |
| miruro | No resolve gate, by budget. WAF may still be the blocker | exemption test, resilience plan |
| animegg | Probe would false-fail playable URLs | exemption test |
| hianime | Lane default. Gate is the master playlist, not each variant | exemption test, `hianime/direct.ts` |
| rivestream | No `context.cache`. Dead backends are demoted in-process, not persisted | `rivestream/direct.ts`, `rivestream-demoted-backends.test.ts` |
| youtube | Watch URL plus yt-dlp. Out of the direct-stream gate on purpose | `youtube/direct.ts` |
| anidb | Removed from the roster. Package remains for fixtures. `allanime:` is still stripped in four places in `packages/core/src/title-identity.ts`, plus `title-identity-persist.ts` and `HistoryMetadataHealer.ts` | plan 021 stage 5, still open |
| geo-block detector | `detectGeoBlockedProviderResponse` (`packages/relay/src/detect-geo-block.ts`) is called from its unit test only. A 403 does not become a relay hint | plan 021 stage 2 |

Plan 021 stages 1, 3, and 7 are landed (relay metadata flag, `listEpisodes`
identity, single resolve path). Stage 6 (fallback loop ignores
`fallbackPolicy`) is half true: `resolveSequentially` halts the chain only on
cross-provider offline evidence. `guided-action` and `no-fallback` change the
timeline copy in `PlaybackResolveService` and the per-provider `retryable`
bit, which already stops further attempts on that provider. They do not stop
the next provider. Stopping the whole chain on `blocked` would skip a healthy
fallback after a captcha. If stage 6 is picked up, halt on offline-shaped
`no-fallback`, and keep walking after `blocked`.

`ProviderLane` is still declared in both `apps/cli/src/domain/types.ts` and
`packages/types`. `.plans/roadmap.md` already tracks that under package
boundaries. Not a provider-runtime change.

## Dependency order

```text
P0.1 stamp resolveMs
  -> P2.8 hedge-delay calibration
  -> (optional) P2.10 shadow probe uses the same sample

P0.2 matrix roster pin          (independent)

P1.3 cycle hedge, rivestream/movy first
  -> Videasy only after a session-guard race test

P1.5 manifest revision drops provider caches
  -> P1.7 AllManga crypto hotfix
  -> P1.6 if the new anime/series order is shipped as a manifest

P1.4 work-lane policy table     (independent)

P2.9 survival rates, P2.11 Miruro budget, P2.12 adapter debt
```

## Unknowns

- Whether the pinned manifest
  (`apps/cli/src/services/providers/provider-manifest-pin.json`, key id
  `kunai-manifest-202611`, GitHub `provider-manifest` download URL) is present
  and current. The pin file is not empty. This pass did not fetch it. Urgent
  refresh is wired (`onProviderDown` -> `maybeUrgentProviderManifestRefresh`,
  15 minute gate) and still no-ops when URL or keys are missing at runtime.
- Whether `#724` / the AllManga canary is still `build-id-rotated`.
- Whether every Miruro mirror is still a Cloudflare challenge.
- Current p50 resolve time per provider. `medianResolveMs` is unpopulated, and
  the only bench numbers in-repo are from 2026-05 under `.reference`.
- Videasy session-guard behaviour under parallel candidate requests.
- Whether movie and series fallback orders are supposed to diverge.

## Tests and benches

| Check | What it actually covers |
| --- | --- |
| `apps/cli/test/unit/services/playback/provider-ordering.test.ts` | Sort when `medianResolveMs` is injected. Does not prove production writes it |
| `apps/cli/test/unit/services/playback/provider-health-observation.test.ts` | EWMA failure rate and a supplied `resolveMs` |
| `apps/cli/test/unit/services/playback/provider-candidate-planner.test.ts` | Suggestion promotion and down-primary-last |
| `packages/core/test/provider-cycle-racing.test.ts` | Raced cycle, unused by adapters |
| `packages/core/test/core.test.ts` | Cross-provider hedge |
| `packages/providers/test/provider-resolve-gate-coverage.test.ts` | Shared gate, four runtime exemptions |
| `apps/cli/test/unit/container/bootstrap-providers.test.ts` | Roster and sweep parity. Not matrix parity |
| `apps/cli/test/unit/services/providers/provider-hotfix-manifest.test.ts` | Sign, expiry, rollback, lane merge |
| `apps/cli/test/unit/live/provider-matrix-report.test.ts` | Report shaping, not which providers run |
| `bun run test:live:matrix` | Seven providers. README overclaims |
| `bun run test:live:providers` | All 16, serial, not one evidence report |
| `bun run test:live:mpv` | Decode for the providers that smoke implements |
| `bun run test:live:allmanga-crypto` | Pinned AllManga constants |
| `.github/workflows/provider-status-sweep.yml` | Resolve-level board, not decode |
| `.reference/experiments/scratchpads/provider-latency-bench.ts` | Historical lab harness at `45e9123b0`. Not on disk in this worktree. Not a CI gate |
