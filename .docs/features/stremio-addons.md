---
status: current
lastReviewed: "2026-12-26T12:15:00Z"
---

# Stremio addons

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Stremio addons are experimental and off by default. Kunai ships none. Enable them in Settings → Sources → Experimental: Stremio addons or run `kunai addons enable`.

Only install addons you trust.

A user can add Stremio addons as movie and series sources. An addon exists only
because the user gave its manifest URL, and addon providers stay inert until
both `experimentalStremioAddons` and a stored risk acknowledgement are set —
`stremioAddonsEnabled` in `apps/cli/src/domain/provider/stremio-addons.ts` is
the single gate, re-read from the config file each time so a standalone
`kunai addons disable` stops a running session at the next resolve. Each
installed addon is one provider in the movies and series lane, ordered and
switched off like any bundled provider.

## What an addon may do

An addon is an HTTPS server that answers two JSON requests. Nothing it sends is
executed, and every field Kunai reads is schema-checked first
(`packages/providers/src/stremio-addon/protocol.ts`).

| Rule                    | Where it is enforced                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| HTTPS, public host only | `parsePastedStremioAddonUrl` / `parseStremioAddonUrl` on entry and load; hops in `client.ts` |
| Bounded responses       | `STREMIO_ADDON_LIMITS`: manifest 512 KiB, stream list 2 MiB, 200 streams read                |
| Bounded time            | `STREMIO_ADDON_TIMEOUTS`, inside the shared per-attempt budget                               |
| HTTP(S) media only      | `classifyAddonStreams` keeps public http(s) URLs, rejects DASH, and counts skipped kinds     |
| Probed before success   | `verifyCandidateStream` (`requireVerifiedMedia`), with the stream's own request headers      |
| Never metadata-relayed  | the manifest declares `relaySafe: false` and has no relay profile                            |

Torrents (`infoHash`), YouTube ids, external pages, DASH manifests (`.mpd`),
non-http schemes and private-address URLs are not playable. They are counted in
a `source:skipped` trace event and named in the failure message, never dropped
without a trace.

## What an addon stream may be and how it plays

An addon stream is playable when it proves either:

- a direct or guarded-redirecting video file: MP4-family (`ftyp`) or
  Matroska/WebM (`EBML`), or
- a verified HLS playlist (`#EXTM3U`) whose variant/media playlists, keys/maps,
  and first real segment pass public-target guards and carry positive media
  bytes (TS sync, fMP4, or ISO box evidence).

DASH (`.mpd`, `application/dash+xml`, `<MPD`) is refused with a clear reason.
Timeouts and indeterminate responses stay refusals.

The check is `requireVerifiedMedia` in `packages/providers/src/shared/stream-reachability.ts`
(with container/playlist evidence helpers in `verified-media-evidence.ts`). It
follows up to 3 redirects hop by hop through `fetchProbeTarget` (public hosts +
DNS pinning on every hop, stripping sensitive headers across origins), and runs
both at the resolve gate and immediately before playback handoff (first mpv
spawn, persistent `loadfile`, in-process reconnect, and VLC launch). A fresh
resolve attestation never skips the strict preflight.

Every desktop addon stream (direct files, redirecting files, and HLS playlists)
for both `mpv` and VLC routes through Kunai's loopback `StreamGateway`
(`apps/cli/src/infra/player/stream-gateway.ts`) via `prepareAddonStreamTarget`
and `AddonRelaySlot` (`apps/cli/src/infra/player/addon-stream-relay.ts`):

- The gateway binds `127.0.0.1` on an ephemeral port with a 128-bit unguessable
  token and `idleTimeout: 0`.
- Every upstream request, redirect hop (max 3), rewritten HLS variant/segment,
  key, and init map is fetched by Kunai through `fetchGuardedStreamTarget` with
  DNS pinning and private-network refusal — the player never contacts remote
  addon URLs directly, so mid-playback redirects or DNS rebinding to LAN or
  loopback targets fail closed inside Kunai.
- Progressive files and HLS segments stream incrementally without whole-segment
  buffering, preserving HTTP `Range` / `206` seeking and multi-variant /
  multi-audio HLS tracks.
- Because the player only talks to `127.0.0.1`, obsolete mpv direct-confinement
  flags (`stream-lavf-o=max_redirects=0`, `load-unsafe-playlists=no`,
  `curl-enabled=no`, `tls-verify=yes`) are removed; `--ytdl=no` remains scoped
  for loopback gateway URLs.
- Each addon playback owns its own gateway slot; stopping, switching episodes,
  or reconnecting tears down only the superseded gateway without clobbering a
  live stream.

Excluded paths remain refused:

- **Downloads**: `PlaybackResolveWorkService` excludes addons on download
  intent, and `DownloadService` rejects addon provenance at enqueue and after
  resolve (`yt-dlp` does not run through `StreamGateway`).
- **Android handoff**: `handoff-player-service.ts` refuses `stremio-` sources
  before opening a gateway or launching an intent.
- **Phone playback**: `phone-playback` sets `excludeStremioAddons: true`.

## Subtitles an addon offers

Addon subtitle URLs go through the shared
[desktop subtitle fetch boundary](../playback-source-inventory-contract.md#desktop-subtitle-fetch-boundary).
Kunai sends no addon credentials or headers to subtitle hosts. mpv receives
an owned local file for each accepted track.

## Identity

Addons are asked by IMDb id: `tt…` for a movie, `tt…:season:episode` for an
episode. The id comes from the title when it carries one, else from TMDB's
`external_ids` record for the title's TMDB id (`resolveImdbIdFromTmdb`). It is
never matched by title text. Only a definitive JSON 404 is "TMDB has this title
and no IMDb id" (`unsupported-title`). A mirror HTML 404, or any other failure
to ask, is a retryable `network-error` and is not cached.

Season and episode numbers are sent as Kunai has them, which is TMDB's
numbering. Addons number episodes the way IMDb does. The two agree for most
series; where they differ (specials, split seasons) an addon can answer for a
different episode or with nothing. No remapping is attempted.

Anime mode does not use addons. Kunai's anime lane is keyed on AniList ids and
Stremio anime addons are keyed on Kitsu ids, with no exact map between them
here.

## The manifest URL is a secret

A configured addon often carries the user's settings, and sometimes an account
token, in the URL path. So:

- The provider id is `stremio-<host>-<8 hex of sha256(url)>`: stable, and free
  of the path.
- Only the host is shown, logged, traced or put in an error. Client errors name
  the addon by host and strip any URL from transport messages.
- `kunai addons list`, `kunai addons add` capability summaries, Settings
  confirmations, and JSON output never print the URL or gateway token.
  `add --stdin` keeps it out of argv and shell history; prefer it for
  token-bearing URLs.
- The URL is stored in `config.json` as `stremioAddons[].url`. It is not in the
  credential vault.

Configured URLs (with a path before `manifest.json`) may contain secrets in
forms a scrubber cannot recognize. Kunai shows `addon @ host` for those
installs and withholds arbitrary addon-supplied display text, including
cached names and versions. Unconfigured addons may show sanitized names. The
scrubber removes path and query parts, including compound and decoded values,
and absolute URLs from addon text before interpretation.

## Lifecycle

| Action                   | Takes effect                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------- |
| Enable / disable         | Next resolve in the running session (`syncStremioAddons`); installed list persists |
| Add (Settings or CLI)    | Next resolve in the running session (`syncStremioAddons` + live `engine.modules`)  |
| Remove (Settings or CLI) | Next resolve in the running session (`syncStremioAddons` + live `isInstalled`)     |
| Reorder or switch        | Immediately, through `providerPriority` and `disabledProviders`                    |

`ProviderEngine.registerModule` / `unregisterModule`, `ProviderRegistry.syncModules`,
and `Container.syncStremioAddons` keep the live module set synchronized whenever
Settings persists changes (`apply-settings-to-runtime.ts`) without restarting
the app.

A new addon is appended after the bundled providers, so it is a fallback until
the user moves it. Removing one also removes its id from the default provider,
the fallback order, the switches and per-title choices
(`removeStremioAddonFromConfig`).

Startup contacts no addon. The manifest is fetched on add (for inspection and
confirmation) and on first resolve (cached for 12 hours); the mapped IMDb id is
cached for 30 days. The stream list is requested on every resolve. Recording a
manifest display name only updates that entry in the current stored list; an
entry another process removed is never re-added.

## Entry points

- `kunai addons enable | disable | list | add <url> | add --stdin | remove <n> | check [n]`
  (`apps/cli/src/services/providers/run-addons-command.ts`). `enable` requires
  the risk acknowledgement — interactive confirmation, or `--accept-risk` when
  any standard stream is redirected — and writes the flag plus timestamp
  together. EOF or an empty answer refuses without recording consent;
  `disable` patches only the flag. While off, `add` refuses before reading
  stdin or contacting the addon, and `list`/`check` report the disabled status
  without touching the network. `add` accepts `stremio://…`,
  `https://…/manifest.json`, home URLs, and `/configure` links (via
  `parsePastedStremioAddonUrl`), fetches the manifest, prints a one-line
  capability summary (`inspectStremioAddonManifest`), and asks before keeping
  in interactive terminals.
- **Settings → Sources → Stremio addons** (`apps/cli/src/app-shell/settings/registry/addons.ts`),
  with **Experimental: Stremio addons** beside it. Pasting any supported URL
  runs `container.inspectStremioAddon`, shows the one-line manifest capability
  summary, and asks **Keep source** / **Discard** (defaulting to **Discard**
  when the addon has no streams or offers only torrents).
- **Command palette `/add-source`** (`apps/cli/src/app-shell/workflows/provider-workflows.ts`)
  and the **Add a source** (`a`) action on the film/series `no-stream` screen
  (`apps/cli/src/app-shell/playback-failure-view.ts`), jumping straight to the
  addon add row (or the opt-in toggle while addons are off).

## Code

| Piece                                   | Path                                                                                                           |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Protocol schemas, limits, inspection    | `packages/providers/src/stremio-addon/protocol.ts`                                                             |
| URL rules, paste parser, provider id    | `packages/providers/src/stremio-addon/addon-url.ts`                                                            |
| Guarded HTTP client                     | `packages/providers/src/stremio-addon/client.ts`                                                               |
| Stream classification                   | `packages/providers/src/stremio-addon/streams.ts`                                                              |
| Provider module                         | `packages/providers/src/stremio-addon/module.ts`                                                               |
| Verified media & HLS probe evidence     | `packages/providers/src/shared/stream-reachability.ts`, `verified-media-evidence.ts`                           |
| Loopback stream gateway & addon relay   | `apps/cli/src/infra/player/stream-gateway.ts`, `addon-stream-relay.ts`                                         |
| Stored list helpers                     | `apps/cli/src/domain/provider/stremio-addons.ts`                                                               |
| Module factory, IMDb lookup, inspection | `apps/cli/src/services/providers/stremio-addon-modules.ts`, `inspect-stremio-addon.ts`                         |
| Live registration & sync                | `apps/cli/src/container/bootstrap-providers.ts`                                                                |
| Settings & `/add-source` entry          | `apps/cli/src/app-shell/settings/registry/addons.ts`, `apps/cli/src/app-shell/workflows/provider-workflows.ts` |

## Downloads

Downloads refuse addon streams: `DownloadService` rejects an addon provider id at enqueue (`DownloadEnqueueRejectedError` code `addon-source`) and again after resolve, so a fallback that lands on an addon is refused too. yt-dlp would fetch the URL outside `StreamGateway`; lift this only when downloads share that guarded fetch.
