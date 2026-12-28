---
status: current
lastReviewed: "2026-12-25T15:20:00Z"
---

# Playback Source Inventory Contract

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Use this doc when changing provider retry behavior, source/quality/language switching, stream cache keys, provider fallback, or playback picker data.

This is a narrow contract doc. For broader context, read:

- [.archive/plans/provider-result-contract.md](../.archive/plans/provider-result-contract.md) for provider ownership.
- [.plans/search-service.md](../.plans/search-service.md) for catalog/search ownership.
- [.docs/ux-architecture.md](./ux-architecture.md) for shell and overlay behavior.
- [.docs/provider-dossiers/](./provider-dossiers/) and `.reference/experiments/scratchpads/provider-*/*.md` for provider evidence.

## Principle

Providers own provider-specific mess. The playback runtime owns user policy. The UI renders normalized inventory and never scrapes.

A selected source is a selection fact, not evidence that playback started.
Failed-current annotations retain the selection for recovery without a
`playing` badge. Source details deduplicate native labels and host evidence.
Subtitle candidates may be available before mpv attaches or selects them;
the shell must preserve that distinction and honor explicit Off observations.

```text
provider module
  -> provider-specific source retry / mirror probing / variant extraction
  -> normalized ProviderResolveResult
  -> playback resolve service cache + fallback policy
  -> UI source, quality, subtitle, audio, and diagnostics views
```

## Tracks selections against warm inventory

An exact stream choice must still exist in cached `streams`. A source choice
may exist either on a stream or in declared `sources`: cycle providers defer
non-winning mirrors until the user requests them. A source with no streams yet
must reach the provider's preferred-source resolve path, rather than being
rejected as stale by the shell. A known inventory that no longer contains the
chosen source or stream rejects the pick with visible recovery feedback;
a missing/unknown cache row permits a fresh resolve. Declarations never make a
missing exact stream valid and never attest playback reachability.

## Provider Responsibilities

Each provider owns:

- source and mirror ordering
- retry classification for its own source failures
- hard-sub, audio, subtitle, quality, header, expiry, and referrer evidence
- normalized `sources`, `variants`, `streams`, `subtitles`, `failures`, and trace events
- language availability when the provider exposes it up front

Providers should not:

- decide global provider fallback
- write history
- write cache directly
- launch or control `mpv`
- hide exhausted providers behind `null` without structured failure evidence

## Retry And Fallback

Provider-internal retry happens before provider fallback.

- Retry only retryable failures: timeout, transient network error, empty response when the source commonly races.
- Do not retry deterministic failures: unsupported title, unavailable sub/dub mode, parse failure caused by a known schema mismatch, missing runtime.
- Default source attempt policy should be short and bounded: two attempts maximum for retryable source failures unless a provider dossier justifies a different policy.
- Provider fallback starts only when the active provider is exhausted or the user explicitly requests fallback.

Abort semantics:

- Hard abort: title/episode changed, quit, shutdown. Stop work and do not mutate current playback.
- Soft abandon: user requested fallback while provider work is still in flight. The UI may move on immediately. If the abandoned provider completes with a healthy full inventory before cancellation lands, the runtime may cache it but must not switch current playback back to it.

## Cache Shape

Cache inventory before selected stream.

Use `ProviderResolveResult` as the persisted source inventory unit whenever possible. It extends
the shared `ProviderSourceInventory` facade, which contains only provider/playback facts:
selected stream, discovered sources, variants, stream candidates, subtitle candidates,
external IDs, release facts, and artwork. Resolve bookkeeping such as trace, failures,
health deltas, and cache policy stays on `ProviderResolveResult`.

Use the facade when a consumer needs the inventory shape without implying that it owns
resolve lifecycle state. Keep the database cache storing the full resolve result unless
we intentionally split trace/failure storage later.

Recommended cache concepts:

- `catalog-search`: search results, aliases, poster, metadata source, ratings.
- `episode-list`: provider or catalog episode list, including sub/dub availability when known.
- `source-inventory`: full provider result for a title episode and language context.
- `stream-url`: selected direct URL only when it is separately useful and expiry is understood.
- `subtitle-list`: subtitle candidates by title, episode, provider, source, and language.
- `provider-health`: recent source/provider failures and survival rate.

`source_inventory` already exists in `@kunai/storage`; wire it before adding another table for the same concept.

## Cache Keys

Inventory keys must separate independent dimensions:

```text
provider id
provider result schema version (currently v5)
media kind
title id
season / episode / absolute episode
exact, case-sensitive provider-native episode identity when selected from a provider catalog
audio mode or language, such as sub/dub
subtitle language or none
quality preference (temporary partition — see below)
startup priority
runtime class when behavior differs
region/account/debrid scope when introduced
```

Ideal end state: quality is not part of the inventory key when the provider returns
all qualities up front, because quality is then a selection over cached inventory.

Current exception (`SOURCE_INVENTORY_SCHEMA_VERSION = "v5"`): cached
`ProviderResolveResult.selectedStreamId` is quality-influenced, so inventory rows
are temporarily partitioned by `qualityPreference`. Explicit invalidation, Tracks
cross-provider hints, Videasy lazy probes, and phase-B in-flight dedupe all use
the same identity (`buildSourceInventoryCacheKey`). Diagnostics expose only short
key hashes, never full preimages.

Quality may also be part of a deferred variant key when the provider genuinely
requires another call to materialize a specific quality.

## Source, Quality, And Language Switching

Source and quality pickers must read from cached inventory.

- Source change: select the best stream within the session quality preference from the chosen `sourceId`. A pin that already
  selected an audio/mirror lane must not become an explicit first-rung choice: HiAnime
  consumes its sub/dub pin before quality selection, and AnimeGG ignores the matching
  active-mirror pin when ranking that mirror's qualities. An explicit stream id still
  chooses the exact rung.
- Quality change: select the chosen stream or variant without recomputing inventory.
- Subtitle change: select from `subtitles` or a separately cached subtitle list; do not refetch unrelated streams.
- Tracks merges session-attached `subtitleList` tracks into the view alongside provider
  subtitles, deduplicating attached URLs against provider and other attached rows.
  Selecting Off keeps the choices available. Session attachments do not alter the
  persisted provider inventory or claim provider extraction evidence.
- During live playback, the Tracks subtitle section (including `/subtitle` and
  the player picker request) applies external tracks and Off through
  `selectCurrentSubtitle`. Update the selected row only after the player accepts
  the choice, and never overwrite a stream replaced during that acknowledgement.
  Embedded tracks that require a restart follow the stream-selection path.
- Native mpv `sid` and `sub-visibility` observations are file-local live facts,
  separate from the saved language preference and provider inventory. The watching
  label and Tracks selection use those facts when known, including hidden and Off.
  Late inventory may select the requested default when no subtitle has played yet.
  A native On/Off choice wins over later inventory, and an explicit accepted pick
  can restore visibility. Process-wide visibility survives file replacement even
  when mpv emits no new visibility event. Startup and persistent `loadfile` both apply
  `sid=no` for Off. Replies from a replaced file cannot rewrite its successor. Late external
  search completion merges into the current stream, preserving native state and
  explicit Off; a replaced source/file receives no stale lookup result.
- Unchanged or stale picks and live subtitle acknowledgements return no restart
  intent. Pre-play continues to launch the resolved stream; post-play stays on its
  menu. A player rejection reports feedback without replaying the unchanged stream.
- Audio/sub-dub change: reuse cached inventory only if that audio mode was included in the inventory. Otherwise resolve a separate inventory key for the requested mode.

Never let one selected source overwrite another source's inventory. Store the full normalized result, then store user selection as separate playback intent.

YouTube quality rows use exact yt-dlp format IDs, shared across extractor-client
connection lanes. Equal heights alone are not equivalent: codec, reported FPS,
reported average bitrate and the format ID distinguish the discovered rows.
The selected stream stays first within its row; other quality rows prefer that
same connection when present. Tracks and the standalone quality picker consume
this ordering. Source-only connection switches retain the current format when
the target lane has it; Auto clears that preference through both the picker and
episode selection coordinator, including reuse of a cached low-format stream. Other providers retain
source-specific quality rows.

An exact YouTube choice pins the discovered video format (plus best audio when
the format is video-only); it has no fallback to another video format. Metadata
does not prove that every client can play it. The watch-URL handoff is checked by
mpv, and bitrate describes extractor metadata rather than measured throughput.

Resolve-gate fallback preserves the initial selection intent in `selectionDecision.reason`;
`selectedQualityRank` describes the accepted rung actually shipped. AnimeGG keeps the
chosen rung first, then ranks remaining fallback rungs by quality before its three-candidate cap.

## Resolve Work Identity And Request Economy

Playback resolve work is deduped by a local `ResolveWorkKey` owned by the CLI
playback layer. The key represents output-equivalent playable work: title,
episode, provider, language preferences, source/stream/quality selection,
freshness policy, and work purpose. It intentionally does not include the budget
lane, so an exact near-EOF prefetch and foreground playback request can join the
same physical resolve. The join itself is `createKeyedJoiner`
(`apps/cli/src/infra/concurrency/keyed-joiner.ts`): each consumer leaves on its
own signal, the last one out aborts the resolve with its reason, and a consumer
arriving after that starts a fresh resolve rather than joining the cancelled
one.

Budget lane is still recorded in the local ledger:

- `user-blocking`: foreground playback, recovery, and explicit source changes.
- `near-need`: next-episode prefetch near handoff.
- `background`: non-critical local maintenance or download work.
- `manual-diagnostic`: approved debug/live-smoke work only.

Fresh exact stream cache hits return without provider work and without routine
stream validation. Stale, fragile, recovery, dead-stream, source-inventory, and
near-handoff paths may validate one selected candidate before use. Browsing
source, quality, or subtitle options is inspection-only and must not create
provider/cache network work until the user confirms a selection that requires a
playable stream.

The resolve ledger records skipped work as deliberately as performed work:
cache decisions, joined lanes/intents, provider attempts, selected source/stream
IDs, and counts for already discovered sources, streams, variants, subtitles,
language facts, artwork, timing hints, and external IDs. It stores hashes and
classified facts, not raw URLs, headers, cookies, subtitle URLs, or title IDs.

## Variant Model By Provider Shape

Use the same normalized fields everywhere, but do not force every provider into
the same user-facing hierarchy.

- Anime providers: `presentation` (`sub`, `dub`, `raw`) is a first-class
  variant dimension. `sourceId` / `serverName` is secondary inside that mode.
  A sub stream and a dub stream are not interchangeable even when their server
  names match.
- Series/movie providers: `sourceId`, `serverName`, and `flavorLabel` are often
  the first useful identity. Audio language can be metadata on the source or
  stream (`audioLanguages`) when the provider exposes it. Some providers encode
  language in a source family, so preserve both the source and language fields.
- Quality is a selectable stream or variant inside the chosen source/presentation
  when the inventory already contains all qualities. Only resolve again when the
  provider truly defers a quality-specific URL.
- Hard subtitles and embedded/external subtitles are different facts. A hard-sub
  stream should advertise `hardSubLanguage` / `subtitleDelivery: "hardcoded"`;
  soft subtitle tracks should stay in `subtitles`.
- HLS master playlists carry their own inventory: `#EXT-X-MEDIA` rendition
  groups are parsed by `expandHlsMasterInventory` in
  `packages/providers/src/shared/hls-ladder.ts`. Renditions with a `URI` become
  audio/subtitle track candidates; `TYPE=AUDIO` renditions without a `URI`
  (muxed audio) still contribute their declared `LANGUAGE` to the stream's
  `audioLanguages`. `CLOSED-CAPTIONS` rows are skipped — embedded captions are
  read in-container by the player.
- HLS variant quality is measured, not labelled: a `#EXT-X-STREAM-INF` row's
  rung comes from `RESOLUTION` through `hlsResolutionQualityClass` (the long
  side scaled to 16:9, so a letterboxed 1920x804 encode is 1080p), and `NAME`
  only labels rows that declare no size. A row with neither ranks 0, never its
  raw `BANDWIDTH`; bandwidth only orders equal rungs. A master kept whole
  because its audio lives in a separate rendition still ranks by the highest
  rung it declares (`parseHlsMasterMaxHeight`), so it competes with other
  sources as the quality it is.

UI surfaces can simplify this into tabs like "Sub", "Dub", "Servers", and
"Quality", but diagnostics must always show the underlying `providerId`,
`sourceId`, `variantId`, `selectedStreamId`, presentation, languages, quality,
and subtitle evidence. This keeps the CLI familiar to streaming-site users
without losing the debuggable engine contract.

IntroDB and AniSkip timing are playback-session metadata, not source selection
metadata. Timing lookup should attach after title/episode identity is known and
should not cause a stream/source refetch unless the title or episode changed.

## Hard-Sub, Soft-Sub, And Dub Display

The UI should distinguish:

- audio language, for example `audio ja`, `audio en`, or `dub`.
- hard-sub language, for example `hardsub en`.
- soft subtitles, for example `12 soft subs`, `soft sub en selected`.

Availability states:

- `available`: provider explicitly returned this mode or language.
- `unavailable`: provider explicitly returned no candidates for it.
- `unknown`: provider does not expose it without resolving.

Avoid implying soft subtitles when only hard-sub is available. Avoid calling external subtitle services when provider hard-sub satisfies the current mode and the user did not ask for soft subtitles.

Automatic attachment matches ISO 639-1 and ISO 639-3 language codes through the
shared provider language normalizer. English remains a temporary fallback when
the preferred language is absent; an attached, identified English track must not
suppress a late search for French or another configured language. Matching
provider inventory satisfies the preference without that search. Preserve an
explicit interactive selection and an attached track without language evidence.
Late search still requires online playback, proven TMDB identity, and the user's
Wyzie key; disabled subtitles and satisfying hard subtitles suppress it.

### Subtitle track identity

Two subtitle tracks are the same track only when their URLs match without the query and
hash **and** their languages agree. Comparing without the query absorbs the rotating
tokens providers use to re-sign one file. Checking the language keeps tracks that differ
only by query apart, such as YouTube `timedtext?lang=en` and `?lang=fr`. A track with no
known language stays distinct from every other URL. An extra row costs nothing, but a
lost language cannot be recovered. One helper,
`apps/cli/src/domain/subtitle-track-identity.ts`, makes this decision for the inventory
merge and ranking dedupe in `apps/cli/src/subtitle.ts`, the mpv attach dedupe, and the
download sidecar's language label. The interactive picker numbers rows that would
otherwise share a label and detail.

YouTube is the only production provider whose caption URLs differ by query alone. The
other adapters pass through upstream file URLs that differ by path and at most carry a
signing token. A Stremio addon with private configuration drops the subtitle language,
so its tracks are kept apart. The language is the normalized two-letter code, so script
variants that normalize alike, such as `zh-Hans` and `zh-Hant`, still count as one track.

## Desktop subtitle fetch boundary

Kunai downloads external subtitle URLs before handing a file to mpv. The rule
applies to the primary and alternatives at launch, persistent replacements
and reconnects, interactive picks, and late attachments. It applies to both
TMDB and anime inventories, Wyzie results, and user-installed Stremio addons.
The boundary checks the actual URL regardless of the adapter's track label.

The shared downloader pins a public address and validates every redirect before
connecting. It caps each request at three seconds and 512 KiB, and derives the
file extension from a WebVTT, SRT, or ASS body. Playback stores the result in an
owner-only file under a private directory, with at most 64 distinct URLs per
scope. The launch or playback cycle owns cancellation and cleanup. Refused
tracks produce a diagnostic without the URL or headers, and playback continues.

Media request headers apply to the media origin. KickAssAnime's caption CDN
gets the player Origin header only. All provider-supplied headers are dropped
on cross-origin redirects. Stremio subtitle requests carry no addon headers.
The scoped media origin comes from the original stream even when the media is
materialized into a local manifest or handed to a playback relay.

Downloads use the same fetch and format validation for the selected subtitle
sidecar. A refused download leaves the video playable and the sidecar
repairable. Verified local-library tracks retain their existing paths. mpv's
built-in demuxing of media tracks is separate from Kunai's external inventory.
YouTube supplies captions from resolved metadata. Desktop mpv and yt-dlp
downloads leave those caption URLs to Kunai's guarded fetch.

| Production provider | Remote subtitle candidates                             |
| ------------------- | ------------------------------------------------------ |
| Videasy             | Captions from the API response                         |
| VidLink             | API captions and manifest renditions                   |
| VidRock             | Captions discovered in HLS worker manifests            |
| Rivestream          | Captions from lane payloads and HLS manifests          |
| MOVY                | Captions from lane payloads and HLS manifests          |
| AllManga            | Source-provided primary and alternate caption URLs     |
| HiAnime             | Caption URLs from the embed response                   |
| Miruro              | Caption URLs from the source response                  |
| AnimeGG             | None                                                   |
| KickAssAnime        | Caption URLs from the player page                      |
| YouTube             | Manual and automatic caption URLs from yt-dlp metadata |

## Anime Title Aliases And Search Display

English, Romaji, native, provider title, and synonyms are catalog/search metadata, not provider resolve work.

Switching anime title display preference must be a pure projection over `SearchResult.titleAliases`. It should not refetch search results when aliases are already cached.

## Runtime Dependency Stance

The source checkout currently requires Bun for development and local source runs. The codebase uses Bun-first APIs and tooling (`Bun.spawn`, `Bun.which`, `Bun.file`, `Bun.connect`, `Bun.hash`, workspaces, lockfile behavior).

For beta, prefer reducing onboarding friction through packaged binaries or installer checks over porting the runtime to Node/npm. A Node-only source path is possible later, but it would add compatibility work across process, socket, filesystem, bundling, and package scripts without improving playback reliability first.

## Session track choices

`SessionState.playbackTrackPreferences` overlays subtitle and quality choices on
the active media profile. Resolve, prefetch, mpv options, inventory keys and
recovery invalidation consume that same effective profile. Source/provider picks
do not write these choices back to configuration. Auto clears an exact stream
pick and uses best available quality in the active source; numeric picks carry
their quality preference into later source switches.

An accepted live external-subtitle choice updates the override only if its stream
is still current. Rejected or superseded acknowledgements change no preference.
Off clears a provider-default external subtitle during preparation after a new
resolve, while keeping the inventory available for turning subtitles on again.
Hardcoded subtitles remain a property of the video and cannot be removed by mpv.

## Interactive subtitle inventory ownership

An external subtitle picker selection queries the current mpv track list and
selects an existing matching external track by ID. If the URL is not attached,
it adds only that chosen track with its language/title metadata. It does not
re-add the available inventory or report an interactive selection as a late
background attachment. File-generation guards apply across the query and
selection acknowledgements.

A native mpv Off observation clears the selected external URL while retaining
the available inventory and session language preference. Live Off takes
precedence over the visibility flag when no track is selected; visibility Off
with a selected track is reported as hidden. Native On and visibility changes
remain file-local observations rather than saved language preferences.

## Local manifest materialization

Some streams reach mpv as a local file instead of their URL: a finished HLS
playlist, which Kunai has already downloaded to check it
(`services/playback/hls-manifest-materializer.ts`), and AllManga Ak's deferred
DASH pair written as an MPD (`services/playback/deferred-media-materializer.ts`).
A live playlist, or one a relay must fetch, stays remote.

A master playlist is also cut down first (`quickStartHlsMaster` in
`packages/providers/src/shared/hls-quick-start.ts`), because FFmpeg opens every
quality and every audio track in it, one after another, before the first frame.
What stays: the highest bandwidth, which mpv picks anyway, and the default
audio, the language asked for, Japanese and English. All audio stays when there
are two tracks or fewer, or when the language asked for is not named. The full
list is used when that one quality is dead or live. Measured on Linux on
2026-12-23 with Frieren: KickAssAnime 21.7 s to 8 s, AniZone 5.3 s to 3.1 s.

The file is local; what it names is not, so two rules hold:

- Every reference is made absolute against the URL the playlist was finally
  served from, after redirects: segment lines and the `URI="…"` of
  `#EXT-X-KEY`, `#EXT-X-MAP` and `#EXT-X-MEDIA`, relative or host-root
  (`absolutizeHlsManifest`). Anything left relative resolves against the temp
  directory.
- The stream keeps its request headers. The resolve gate probed the remote
  media with them, and mpv must fetch it the same way.
