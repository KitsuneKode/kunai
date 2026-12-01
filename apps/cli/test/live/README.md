# Live Provider Smoke Checks

Live provider tests are opt-in reality checks. They are useful when provider drift, CDN behavior, subtitle availability, or a release candidate needs confirmation, but they must not be required for the default test path.

Each smoke script creates an isolated temporary XDG profile for config, data, and cache. The JSON output includes `isolatedProfile: true` and a `/tmp/kunai-live-*` `profileRoot` so reviewers can verify it did not touch the real application database.

Run them only when network access is intentional. Prefer one focused provider while debugging, then the full set once at the end of a release-candidate pass:

```sh
bun run test:live:videasy
bun run test:live:videasy -- --fixture=bloodhounds
bun run test:live:videasy -- --suite
bun run test:live:rivestream
bun run test:live:vidlink
bun run test:live:allanime "Kimetsu no Yaiba" SJms742bSTrcyJZay
bun run test:live:miruro 1159 21 "One Piece"
bun run test:live:youtube
bun run test:live:matrix
bun run test:live:matrix anime
bun run test:live:matrix vidlink
bun run test:live:mpv vidlink          # proves decode, not probe-200
bun run test:live:allmanga-crypto      # are the pinned mkissa constants still live?
KUNAI_ANDROID_HANDOFF_PLAYER=vlc KUNAI_ANDROID_HANDOFF_URL="<direct-url>" \
  KUNAI_ANDROID_HANDOFF_BINARY="$(realpath ./dist/bin/kunai-android-arm64)" \
  bun run test:live:android-handoff
KUNAI_LIVE_RELEASE_SIGNOFF=1 bun run test:live:release-signoff
KUNAI_LIVE_DISCORD_PRESENCE=1 bun run test:live:discord
```

### Default-route release signoff

Release confirmation needs current evidence for the **default** movie / series / anime routes
(`ReleaseProviderSignoff`), not the full provider matrix.

```sh
# skipped JSON (no network) unless opt-in is set
bun run test:live:release-signoff

# live run + optional redacted artifact (gitignored under artifacts/)
KUNAI_LIVE_RELEASE_SIGNOFF=1 \
  KUNAI_MATRIX_ARTIFACT="$PWD/artifacts/release-provider-signoff.json" \
  bun run test:live:release-signoff
```

Stable fixtures: Inception (`27205`) for the default movie route, Dutton Ranch S01E01 (`299167`)
for the default series route, and Onigiri E01 for the default anime route. Evidence keeps
`configuredProvider` and `successfulProvider` separate, never embeds stream URLs / tokens /
cookies / home paths, and is only acceptable within 24 hours of final approval when every
lane is resolved and reachable.

GitHub Actions: dispatch `.github/workflows/provider-matrix.yml` with `mode=release-signoff`
to upload `release-provider-signoff-<run_id>`. Do not commit timestamped evidence JSON.

### Videasy live smoke (functional + order + performance)

Default fixture is **Dutton Ranch** (TMDB `299167`, Cineby catalog proof). The smoke asserts:

| Check                       | Severity | Meaning                                           |
| --------------------------- | -------- | ------------------------------------------------- |
| stream resolved + reachable | hard     | Real URL + HEAD/range probe                       |
| stream candidates > 0       | hard     | Decrypt/route produced playable rows              |
| first probe Yoru/Neon/Sage  | hard     | Matches Cineby Servers UI catalog lead            |
| Phase A probe order         | soft     | No inverted probes vs website order (Yoru→Neon→…) |
| soft resolve budget (25s)   | soft     | Feels performative                                |
| hard resolve budget (90s)   | hard     | Must not hang                                     |

```sh
# single (matrix default)
bun run test:live:videasy

# named fixture
bun run test:live:videasy -- --fixture=study-group
bun run test:live:videasy -- --fixture=bloodhounds
bun run test:live:videasy -- --fixture=dune

# multi-title suite
bun run test:live:videasy:suite
# or
bun run test:live:videasy -- --suite

# cold cache + relax hard budget on slow links
KITSUNE_CLEAR_CACHE=1 KUNAI_VIDEASY_LIVE_RELAX=1 bun run test:live:videasy:suite
```

JSON includes `score: { functional, performative, ordered }`, `probeOrderLabels`, `selectedSourceLabel`, and per-check results. Unit tests for the assertion helpers live under `apps/cli/test/unit/live/videasy-live-assertions.test.ts` (no network).

Use `KITSUNE_CLEAR_CACHE=1` only when the point of the run is to prove a cold-cache provider path. Do not loop live smokes while iterating; add or update unit/integration coverage around the deterministic seam instead.

For each run, the JSON payload should include:

- `ok` and `skipped`
- `providerId` and selected `engine`
- `isolatedProfile`
- `resolveDurationMs`
- `streamResolved` and `streamHost`
- `failureCodes`
- cache status when available: fresh, stale, validated, refetched, or miss
- stream candidate count and selected protocol
- subtitle candidate count and selected source
- redacted diagnostics export path when a failure needs reporting

`bun run test:live:matrix` runs the focused provider smokes as one serial pass and emits a single
JSON report. It covers every provider `loadProductionProviderModules()` registers; the roster-parity
unit test fails when a production provider is missing. Pass any production provider id or a media
bucket (`movie`, `series`, `anime`, `youtube`) to narrow the matrix while debugging. Each smoke has
a 45-second deadline in the default mode and a 75-second deadline in playback mode, so a provider
outage returns a diagnostic report instead of hanging the pass.

Each matrix row includes a `healthClass` and the strongest positive `evidence` the payload proved:

| Evidence       | Meaning                                                             |
| -------------- | ------------------------------------------------------------------- |
| `playback`     | mpv decoded frames from the selected stream                         |
| `reachability` | the stream probe served bytes, but no decode proof exists           |
| `resolve`      | a stream resolved, with no positive reachability or decode evidence |
| `none`         | no positive stream evidence at all                                  |

`ok` is not positive merely because a smoke exited zero: a skipped prerequisite such as missing
yt-dlp is a red harness row, a normal row is not green without positive reachability or playback
evidence, and a playback-mode row is not green unless its evidence is `playback`. Playback evidence
requires mpv's observed decoded-frame count to meet the frame budget; mpv can exit 0 when EOF wins
first, so process exit alone is never enough. The verifier counts frames entering ffmpeg's decoded-video
filter chain (`showinfo`) across both mpv output streams rather than counting throttled terminal status
samples. Rows also carry `smokeDurationMs`; playback rows carry mpv `durationMs` and
`timeToFirstFrameMs` when a decoded frame was observed. The report summary aggregates fastest/median/
slowest smoke, resolve, total mpv, and time-to-first-frame latency so provider ordering can use measured
startup cost rather than intuition.

| Class                 | Meaning                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------ |
| `healthy`             | The row passed the evidence mode it was asked to prove                                           |
| `provider-drift`      | Upstream route/contract failure (404, exhausted, no playable source)                             |
| `environment-network` | Unreachable upstream: timeout, connect/DNS/TLS, WAF block, or 5xx/maintenance                    |
| `harness-failure`     | No provider evidence at all — no payload parsed, a deadline with none, or a skipped prerequisite |

### Resolve gate and playback

A normal matrix row is not playback proof: `reachability` means bytes answered a probe, not that
mpv could decode them — Rivestream passed for weeks on a stream mpv could not open. Two checks exist
for the difference:

- `bun run test:live:mpv <provider>` decodes real frames with the production
  header split (referer/user-agent as dedicated options, everything else through
  `http-header-fields`). Every production provider has a fixture.
- `KUNAI_MATRIX_PLAYBACK=1 bun run test:live:matrix` runs the same matrix with
  those decode fixtures, so a `healthy` row means mpv opened the stream. Rows keep
  their `mpv` verdict and the summary counts evidence kinds separately. It needs
  mpv on PATH and is slower, so it stays opt-in.

Playback fixtures prove resolve → mpv decode. They do not replace the normal
smokes' provider-specific search, catalog, sub/dub, or quality assertions; judge a
provider from both modes when those lanes matter.

`bun test/live/provider-capability-audit.ts` is the deeper opt-in audit. It covers the production roster
without retired Videasy, measures provider search and episode-list latency where those contracts exist,
runs movie and series fixtures including Breaking Bad S01E02, runs anime continuity fixtures beyond
episode 1 (including a high-numbered One Piece case), records independent probe duration, and keeps one
PNG decode proof per provider. Set `KUNAI_AUDIT_DECODE=0` for the faster resolve/probe-only pass.

- `bun run test:live:allmanga-crypto` answers whether AllManga's pinned crypto
  is still the crypto upstream runs, and reads the bootstrap's own error
  taxonomy to say which half is stale (`unknown_build_id` = bump the id,
  `invalid_boot_token` = re-extract the constants).

Providers verify streams through `verifyCandidateStream`, which takes the
candidate rather than a URL plus separately-built headers, so the probed request
and the shipped request are the same object. Coverage is enforced by
`packages/providers/test/provider-resolve-gate-coverage.test.ts`.

`harness-failure` means the matrix learned nothing, so it must never absorb a
diagnosed provider failure. Row shaping lives in
[provider-matrix-report.ts](./provider-matrix-report.ts) and is unit-tested in
`apps/cli/test/unit/live/provider-matrix-report.test.ts`; a smoke announces its
verdict with the required `ok` field, on stdout or — for early-exit failures
reported through `console.error` — on stderr.

### Cloudflare-fronted providers need an impersonating curl

Cloudflare-fronted providers score the TLS handshake as well as the
source IP. A developer machine on a residential IP gets the real page from a
plain `curl`, so these smokes pass locally with nothing installed. A
GitHub-hosted runner making the identical request is answered with
`403 Just a moment...` in under 100ms.

The client prefers a `curl_<family><version>` wrapper when one is on `PATH`
(`resolveCurlCandidate` in
[curl-impersonate.ts](../../../../packages/providers/src/shared/curl-impersonate.ts))
and falls back to plain curl otherwise, so a missing wrapper is silent: the
challenge page parses as **zero results**, and release signoff reports
`provider-drift` when the truth is `environment-network`. Measured on a runner:
plain curl `403`, `curl_chrome150` `200` with results.

CI installs the wrappers through `.github/actions/setup-curl-impersonate`.
Locally, install any `curl-impersonate` build that provides those wrappers; a
run without one is not evidence that a provider is down.

Optional artifact write (redacts URLs and `/tmp` paths):

```sh
KUNAI_MATRIX_ARTIFACT=./artifacts/provider-matrix.json bun run test:live:matrix
```

GitHub Actions workflow `.github/workflows/provider-matrix.yml` is **manual/scheduled only**, never a
PR gate. It uploads the redacted JSON as an artifact and summarizes classifications in the job
summary. Do not add shared relay URLs or credentials to that workflow.

Do not mark a provider down from a local offline/DNS failure. Confirm general connectivity first, then compare the smoke output with `/diagnostics` and the provider attempt timeline before changing provider code.

### Android handoff smoke

`test:live:android-handoff` runs only inside Android/Termux and requires an
explicit `vlc` or `mpv` selection, an absolute compiled Kunai binary path, and
a caller-owned direct media URL. It
creates and removes a temporary HOME/XDG profile, refuses any root inside the
real profile, invokes the canonical compiled entrypoint, and proves SQLite
WAL/reopen behavior while reporting only the media host. Intent acceptance is not media
start or completion evidence; record VLC/mpv-android playback and return-to-
terminal observations separately.

Provider etiquette:

- keep live calls sparse and purposeful
- do not run live smokes in default CI
- do not hammer one title/provider while debugging
- prefer fixture payloads, mocked fetch ports, and recorded traces for repeated verification
- hold publish when the final live smoke pass shows provider drift that affects the intended release path

## Discord Presence Smoke

`bun run test:live:discord` is safe by default: without `KUNAI_LIVE_DISCORD_PRESENCE=1`, it prints a skipped JSON payload and does not touch local Discord IPC.

When presence behavior changes, run:

```sh
KUNAI_LIVE_DISCORD_PRESENCE=1 bun run test:live:discord
```

Before running the real smoke:

- start the Discord desktop app
- set `KUNAI_DISCORD_CLIENT_ID` when testing a custom Discord application, or rely on Kunai's default application id
- upload Discord application assets with exact keys `kunai` and `subtitles` when validating artwork
- close other Kunai windows or Discord RPC apps using the same application id
- verify the JSON output has `ok: true`, `skipped: false`, and a `ready` connection status
- confirm Discord visibly shows the Kunai activity and clears it after the script exits
- when validating `Open in Kunai`, set `Discord open URL` from `/presence`, inspect the local
  registration with `kunai --install-protocol-handler --dry-run`, then register `kunai://` with
  `kunai --install-protocol-handler`
- click the Discord button and confirm the local picker appears before playback or download starts
