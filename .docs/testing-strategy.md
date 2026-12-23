---
status: current
lastReviewed: "2026-12-22T20:07:30Z"
---

# Kunai — Testing Strategy

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Use this doc when adding tests, refactoring code to improve testability, or deciding what kind of test belongs to a change.

The goal is not "more tests" in the abstract. The goal is confident, maintainable tests that catch real regressions without turning the repo into a flaky lab.

## Repo Test Layout

- keep pure unit tests under `apps/cli/test/unit/`, mirrored by domain or feature area
- keep cross-module deterministic integration tests under `apps/cli/test/integration/`
- keep opt-in live provider smoke scripts under `apps/cli/test/live/`
- keep copyable templates for new contract tests under `apps/cli/test/templates/`
- keep VHS tapes and captured golden outputs under `apps/cli/test/vhs/` for UI demos and visual regression review
- keep the agent verification loop under `apps/cli/test/agent/` — user-path drivers, evidence bundles, wiring scenarios (`bun run test:agent`; not swept into `test:unit`/`test:integration`)
- keep mobile unit/integration contracts under `apps/mobile/test/{unit,integration}/`

`bun run test:live:providers` covers every production provider returned by
`loadProductionProviderModules()`. The roster contract test compares those
modules with the aggregate's executable smoke commands. Retired adapters are
excluded, even when historical fixtures remain in the tree. In particular,
AniDB has no active smoke command after retirement; its old resolve-only script
does not establish current search coverage. Live smokes are opt-in and a skipped
or unrun provider is not a passing provider.

- keep the redacted, opt-in device-evidence validator under `apps/mobile/test/live/`; it validates supplied evidence and never controls a device

The published npm launcher package excludes the entire `test/` tree: its exact tarball allowlist contains `package.json`, `dist/npm-launcher.mjs`, `README.md`, and `LICENSE`. `bun run pkg:check` also rejects compiled binaries and analyze metafiles in the tarball.

## Turborepo Test Execution

`bun run test` is `turbo run test`. Test tasks currently set `cache: false`; selected suites execute on every invocation. Typecheck also disables caching; build tasks can still replay from cache. Use `--force` when reporting fresh execution of those gates.

CLI suites are separate Turbo tasks for scheduling and focused invocation. Because test caching is disabled, a unit-only change selecting the CLI package still runs both suites:

| Command                            | What runs                                                                                                             |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `bun run test`                     | every workspace `test` script; CLI runs `test:unit` and `test:integration` in parallel under Turbo                    |
| `bun run test:unit`                | packages that define `test:unit` (CLI today)                                                                          |
| `bun run test:integration`         | packages that define `test:integration` (CLI and mobile)                                                              |
| `bun run --cwd apps/cli test`      | both CLI suites sequentially (outside Turbo); path args after `--` select files, flag-only args append to both suites |
| `bun run ci:affected` / CI PR jobs | `--affected` — only changed packages and their dependents                                                             |

Live / VHS / Docker smokes stay opt-in and are excluded from CLI unit/integration cache inputs. Test/typecheck tasks depend on a local `transit` node (`dependsOn: ["transit"]`, with `transit` → `^transit`) so dependency-package changes invalidate caches without serializing suites behind each other or behind `typecheck`. Typecheck remains its own CI job. CLI integration depends on `build`, which in turn requires typecheck; this orders shared `dist/` writers. CLI unit tests have no build prerequisite. Formatting has no typecheck prerequisite.

## Verification loop for contributors and agents

A test that runs `git` on a fixture repository builds its environment from
`withoutGitEnv()` in `apps/cli/test/helpers/git-env.ts`. Git exports `GIT_DIR`
and `GIT_WORK_TREE` to hooks, and inside a worktree they point at the real
repository, so a fixture spawned from the pre-push hook with `...process.env`
writes there instead (it once set `core.bare=true` and committed fixture
commits onto a branch). `git-fixture-env.test.ts` fails on a new one.

Every test package that touches file-backed storage carries a `bunfig.toml`
test preload (`test/helpers/storage-preload.ts` at the root,
`apps/cli/test/storage-preload.ts` for the CLI) that runs
`installTestStorageIsolation()` before any test module loads: one throwaway
`KUNAI_CONFIG_DIR` profile per process — and therefore per `--parallel` worker —
rooted at `<root>/profile` (a child of, never equal to, the fake home) with
the `.kunai-profile` ownership marker seeded up front, while HOME/USERPROFILE,
the XDG trio, APPDATA/LOCALAPPDATA all point at `<root>` itself, plus the file
credential backend and `DO_NOT_TRACK=1`.
`storageRootEnv()` still does not set TMPDIR/TMP/TEMP. `os.tmpdir()` follows
those variables, so a helper that points them at a directory and then deletes
it makes every later `mkdtemp` fail, and mpv's Unix socket has to stay under
100 bytes (`resolveUnixSocketPath` skips a candidate at `>= 100`; macOS
`TMPDIR` is already ~50 characters). The preload adds a second layer: one
short directory per process, `kt-<pid>-<4 hex>`, and assigns TMPDIR, TMP, and
TEMP to it before any test module loads. The full path must stay within 64
characters on POSIX. A real temp directory that cannot host that name and
still leave room for `kunai-ipc/kunai-mpv-<16>.sock` (the macOS
`/var/folders/…/T` path the socket tests pin) uses `/tmp` instead. Windows
resolves the parent from TEMP, then TMP. The scratch's `afterAll` is
registered around the profile cleanup so it runs after that cleanup: Bun
invokes preload hooks in registration order and never delivers `exit` or
`beforeExit` to a preload. The hook lists leftover entries, restores the
original TMPDIR/TMP/TEMP, then `rmSync`s the scratch (`maxRetries: 5`). Under
`CI=true` the run fails, naming at most 20 relative entries; the scratch hook
only records the leak and a hook registered last throws it, because Bun skips
every later preload `afterAll` once one throws and the profile guard must still
run; locally it prints
one warning and still removes the directory. Turbo runs package test
processes in parallel against one machine temp directory, so the check is the
contents of this process's scratch, not a diff of the shared temp directory.
Each test still removes the directories it creates (`finally` / `afterEach`);
the scratch is the backstop, including when `fs.promises.rm` resolves while
the directory is still there. Runtime caches are not fixtures and are not
reported: Bun's `node-compile-cache`, and `.dotnet` from the .NET runtime behind
`pwsh` in the installer integration tests. An empty `kunai-ipc` is not
reported either: it is the owner-only mpv socket directory production keeps
under the temp root when `XDG_RUNTIME_DIR` is unset (macOS), but a socket left
inside it is, as `kunai-ipc/<name>`.
Standalone harnesses (launchers, shells, non-`bun test` entrypoints) get the same
environment from `storageRootEnv()` in `test/helpers/storage-env.ts`, re-exported
through `apps/cli/test/helpers/storage-env.ts`; `applyStorageRootEnv()` applies
it in-process and restores the prior values afterward — use it only when a test
needs a _separate_ fixture profile from the one the preload installed. Native
credential vault entries belong to the OS account and are not isolated by a
different HOME, which is why the helper forces `KUNAI_CREDENTIAL_BACKEND=file`
and why `createCredentialVault()` never picks an OS vault under a profile
override. A throwaway profile and a fixed UUID alone do not prevent production
install counts. Backend-specific tests
must use explicit injected environment and spawn ports; they must never probe
the developer's credential store. Installer fixture containment checks use the
target platform's path rules. Reject a path when `relative(root, path)` is
absolute (including Windows cross-drive escapes), starts with a parent segment,
or names a sibling path. The fixture
root itself and child names beginning with dots remain valid.

1. Start with the feature map and the owning test file. Use
   `bun run --cwd apps/cli test:file test/unit/<area>/<file>.test.ts` for a focused
   reproduction; the package script supplies the timeout budget and preload.
   Check resolved config/data/cache containment against the temporary root
   before loading a profile; do not read the real profile to test whether
   isolation worked. The CLI preload also installs the real-profile guard
   (`apps/cli/test/helpers/profile-guard.ts`) _before_ the sandbox applies: it
   stats the platform-default profile plus any valid inherited
   `KUNAI_CONFIG_DIR` profile — the config/data/cache roots, `config.json`, the
   mpv bridge script and both SQLite files — and fails the run, naming each
   path, on any lasting change. It detects, it does not block, it is read-only,
   and it never creates a missing profile.
2. Change the failure trigger deliberately: deferred resolve/reject, cancellation,
   injected clock, or fake timer. A sleep is not an acknowledgement. A generous
   test timeout bounds a hang; it does not prove synchronization.
   `apps/cli/test/unit/architecture/no-real-test-sleep.test.ts` fails when a
   test or integration fixture gains a `Bun.sleep`, `setTimeout`, or
   `setInterval` that is not already allowlisted. An allowlist entry is for a
   real process or an OS wait that has no clock seam, and it has to say why.
   The PlaybackPhase characterization suite shares an isolated fixture process
   and awaits an IPC reply after each scenario disposes its container. Each
   scenario opens its own storage root. The fake player emits control events
   directly, the autoplay clock advances on each tick, and prefetch waits for
   the fixture provider's promise with an injected deadline.
3. For a regression test, temporarily remove the behavior it protects and confirm
   the assertion fails. Restore it before broader validation. Do not mutate source
   while another verification command is reading the same tree.
4. Run the owning suite, then `bun run ci:affected` with a verified
   `TURBO_SCM_BASE`. Missing or stale comparison history is not evidence of a
   small change; inspect Turbo's dry run before relying on selection.
5. `bun run ci:preflight` runs the repository lint baseline, document paths
   and review-date checks before the long tasks in both `ci` and `ci:affected`.
   Plain `bun run lint` does not include this hosted baseline gate. The freshness
   check compares committed HEAD with its base; run it after committing a content
   review date, rather than using a skip flag for meaningful edits.
6. Before handoff, run the required full gates and report the exact revision,
   command, exit status, failures, skips, and cache status. Separate local Linux,
   hosted Windows/macOS, opt-in database/native, and live-provider evidence.

For live CLI behavior use the repo's `verify-kunai` skill and the held-session
`doctor` command. It checks liveness, interactive chrome, contained profile
paths, file credentials and no analytics opt-in; it does not verify source
revision, provider availability or player progress. The launcher shell-quotes
literal environment/path values and refuses storage/vault/DNT overrides. `--command`
remains a developer-controlled shell fragment of extra main.ts arguments.
Reports belong outside the temporary profile. Failed interactive startup saves
a diagnostic report outside the profile and stops only its created session;
`--keep-profile` preserves the shadow directory. Existing sidecars are decoded through a schema and checked
before any inspector read or cleanup; deletion additionally requires the
profile directory to belong to the requested session name. Tests for these commands live in the
separate `bun run test:agent` tier, not the default unit/integration suites.

For manual setup/Settings tests, use `bun run sandbox -- --setup` (or
`scripts/dev-sandbox.sh --setup`). The launcher forces DNT even with `KEEP=1`
and an enabled fixture profile. A test install launched outside the harness
must supply `DO_NOT_TRACK=1` and all storage roots explicitly; the runtime
cannot distinguish an arbitrary manual test install from a real user.

### Analytics fixture smoke

Consent tests may inject `env: {}` only alongside isolated config and
mocked/local ingest delivery. Never pair that bypass with a production fetch.
The regular CLI-to-ingest integration test uses the real ingest and an
in-memory store without any network request.

The opt-in analytics smoke now accepts only an isolated numeric-loopback ingest
fixture with a disposable datastore:

```sh
KUNAI_LIVE_ANALYTICS=1 KUNAI_ANALYTICS_TEST_URL=http://127.0.0.1:3000/api/ping bun run test:live:analytics
```

IPv6 loopback (`http://[::1]:3000/api/ping`) is also supported. Start the fixture
separately; this command does not provision a server or database. Never use a
proxy to production or production database credentials. The smoke requires an
explicit port, refuses remote/default URLs and redirects before sending its
synthetic identity, and awaits a `204` plus a `400` for the extra-key probe.
It does not validate production DNS, deployed ingest, startup latency or counts.
Its regression tests replace fetch before importing the actual smoke, so even
testing rejection of a production URL cannot hit production.

The privacy regressions cover test preload, storage-root helpers, installer
environment propagation, enabled fixture profiles and local smoke restrictions
with `CI=0`. Hosted jobs should set `DO_NOT_TRACK=1` at the job level as well,
especially when launching installed binaries or shell/Docker runners outside
Bun's test preload. All hosted workflows also set `DO_NOT_TRACK=1`; Turbo's
`globalPassThroughEnv` preserves it in strict tasks. The workflow inheritance
and a real strict-mode task are regression-tested with `CI=0`. That supplements the runtime's CI gate and the helper
guards; it does not replace config isolation.

The debounce contract in
`apps/cli/test/unit/app-shell/settle-value.test.tsx` advances Bun fake timers inside
React `act()`. It covers the pre-deadline frame, the final frame, and cancellation
of an older selection's timer. Restore real timers after each test.

The activation-lock multiprocess test drains child output immediately, reports a
nonzero child exit during handshake polling, and kills/reaps every remaining
child before profile cleanup. Keep the real-process mutual-exclusion coverage:
mock-only lock tests cannot establish cross-process exclusion.

Storage corruption recovery tests inject a failure only at the main-file rename
boundary, retaining real SQLite and filesystem assertions. This exercises the
surviving-WAL ordering contract without depending on chmod denying access on the
host. Restore the filesystem spy in `finally`; never report a pass by returning
before the recovery assertions when a platform cannot establish a premise.

The process-shutdown integration tests wait for the isolated data store, then
send the real signal. `startCli` registers signal handlers before initializing
that store, so no UI-mount sleep is required. Require the shutdown-handler
message in the PTY transcript as well as the exit status: the default OS signal
action can produce the same status without running Kunai's cleanup.
The macOS Expect wrapper uses `log_file -a` so disabling console echo does not
also suppress the transcript. The real Expect integration fixture checks both
quiet stdout and retained child output; it skips explicitly without Expect.

The direct CLI runner consumes option values separately from file patterns:
`test -- -t "name"` still searches only unit/integration. Focused runs retain the
20-second baseline; explicit timeout flags override it and
`KUNAI_TEST_TIMEOUT_MS` takes final precedence. Subprocess fixtures in
`apps/cli/test/unit/scripts/default-test-runner.test.ts` verify discovery,
timeout argv, failure propagation, and the Turbo aggregator path.

## Ink Render Harness (`apps/cli/test/harness/render-capture.ts`)

This repo deliberately does **not** use `ink-testing-library`. The local harness
covers what ITL cannot and re-implements the two pieces of ITL's API that are
worth keeping. Do not add `ink-testing-library` as a dependency.

### Why we don't use `ink-testing-library`

- ITL hardcodes `columns: 100`; the kanai shell needs to be tested at 72 / 100
  / 140 (rail collapse, two-pane layouts). ITL's `Stdout.columns` is a getter,
  not a setter, so resize cannot be simulated.
- ITL has no flicker probe. The shell has a real class of "loader desync /
  poster ghost / palette paging dance" bugs that are silent until you watch
  the frame count.
- ITL's `stdin.write()` is a silent no-op against our capture stream. It was
  the only thing worth porting, and we did — see `CaptureStdin.enqueue` below.

### What the local harness provides

| Helper                                  | Use it for                                                 | Notes                                                                                                                       |
| --------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `captureFrame(node, { columns, rows })` | One-shot snapshot at a given width                         | Trims trailing blank lines; deterministic.                                                                                  |
| `captureAllWidths(node)`                | Same node at 72 / 100 / 140                                | Returns `{ narrow, medium, wide }`.                                                                                         |
| `captureSurface(name, node)`            | Write `.txt` snapshots under `apps/cli/test/__captures__/` | For review diffs and committed goldens.                                                                                     |
| `captureResizeSequence(node, steps)`    | Simulate `useStdout` resize events                         | Emits `stdout.emit("resize")`; Ink reads new `columns` from the stream.                                                     |
| `countCommits(node, { durationMs })`    | Manual real-time flicker probe                             | Avoid in default unit tests; prefer `simulateTicks` unless you are deliberately probing real timer behavior.                |
| `simulateTicks(node, { rounds, tick })` | Deterministic flicker probe                                | Replaces `setInterval` with a shim that fires once per `act()` round. No real timers; commit count is exactly `1 + rounds`. |
| `render(node, { columns, rows })`       | Long-lived handle with `rerender` + `stdin`                | Use this to drive `useInput` from tests, change props, or read frame history.                                               |
| `captureFramesSettled(createFixture)`   | Frames for a surface whose layout needs an async read      | Mounts a FRESH fixture per width, awaits its own gate inside async `act()`, unmounts before the next width.                 |
| `captureSurfaceSettled(name, fixture)`  | Write `.txt` goldens for such a surface                    | Same as `captureSurface`, but settled. The `settle()` callback resolves a fixture-owned promise; it must not sleep.         |

### Capture width discipline

Capture harnesses mount the **real** component, never a parallel mock layout, and read the live
terminal width so each named width renders its own layout. A harness that renders at a fixed width
and files the frame under three names does not overflow — it wraps — so a per-line gate alone
cannot catch it.

`golden-captures.test.ts` therefore gates the capture families this program owns
(`downloads`, `calendar-daystrip`, `calendar-rows`, `library-empty`, `library-populated`) on both:

- every non-header line fits the width the capture's own header declares, measured with
  `measureColumns` from `@/domain/text-display` (terminal columns, not JS string length); and
- width-filling surfaces get strictly wider from narrow → medium → wide.

Captures perform no network, subprocess, or timer work: poster rendering is disabled through the
real capability gate (`KUNAI_POSTER=0`), and async surfaces settle a fixture-owned promise.

Harnesses:

```sh
bun run apps/cli/test/harness/capture-downloads.tsx
bun run apps/cli/test/harness/capture-calendar.tsx
bun run apps/cli/test/harness/capture-library.tsx
```

### Settings capture

Use `bun run --cwd apps/cli capture:settings` to refresh review captures for
the registry-driven settings shell. The harness writes main settings, relay URL
input mode, and relay URL validation error frames under `apps/cli/test/__captures__/`.
It is a review aid, not a default unit-test gate.

### `render()` shape

Returns a `RenderHandle`:

```ts
{
  stdout: CaptureStdout;
  stdin: { enqueue(data): void; readonly buffered: boolean };
  width: number;       // remembered across rerender
  rows: number;
  lastFrame(): string; // same as stdout.lastFrame()
  frames: readonly string[]; // accumulated across rerenders
  rerender(next): void;
  unmount(): void;     // idempotent
}
```

Differences from `ink-testing-library`'s `Instance`:

- `stdin.enqueue` pushes a raw chunk (e.g. `"q"`, `"\r"`, `"\x1b[A"`) into the
  read buffer and emits `'readable'`. Ink's `App` subscribes to `readable`,
  not `data` (see `ink/build/components/App.js`), so emitting `readable` is
  what actually fires `useInput` callbacks.
- `width` and `rows` are remembered and re-applied on `rerender` so width
  assertions don't drift across prop changes.
- `frames` is an accumulator across remounts (a remount produces exactly two
  commits: the previous tree's final frame, and the new tree's initial frame).

### Per-test timeout budget

Bun's default is 5000ms. That is too low for two deliberate integration costs:
the docs idempotence test runs the generator twice and can cross 5s under a full
parallel Turbo run, while the Windows SQLite-backed suites open a fresh database
per test and the temp-store registry forces a synchronous full GC per teardown
so Windows releases the file handles. Under full-suite load a test drifts past
5s; one storage test measured 6428ms on one run and 16549ms on the next.

The budget lives on the suite scripts, because that is the one place every
caller shares:

| Script                        | Budget  |
| ----------------------------- | ------- |
| `apps/cli` `test:file`        | 20000ms |
| `apps/cli` `test:unit`        | 20000ms |
| `apps/cli` `test:integration` | 20000ms |
| `apps/docs` `test`            | 20000ms |
| `packages/storage` `test`     | 30000ms |

`test:file` carries that baseline into CI's single-file invocations, including
the PowerShell installer suite. `KUNAI_TEST_TIMEOUT_MS` overrides the budget for every Turbo suite that runs
through `apps/cli/scripts/test-suite-run.ts` (`test:unit`, `test:integration`,
`test:agent`, `test:future`, and `test:file`). Linux CI and the pre-push hook
set it to `60000`; local dev defaults to `20000` when unset. It does not reach
`apps/docs` or `packages/storage`, which carry their own script timeouts.
`run-default-tests.ts` uses the same resolver for direct `bun test` invocations.

Do not reach for the alternatives — both were tried and rejected:
`bunfig.toml`'s `[test] timeout` is ignored outright by Bun 1.3.14, and a
per-file `jest.setTimeout` covers only the file it sits in, which is useless
when the failing test moves. `test-timeout-budget.test.ts` fails if a budget is
dropped. Step-level `timeout-minutes` in CI stays the real hang detector.

### Integration lanes

`test:integration` runs as up to three `bun test` processes side by side
(`apps/cli/scripts/integration-lanes.ts`), because most of its files wait on a
child process. `apps/cli/test/integration-timings.json` holds a duration per
file so the slow ones land in different lanes, and in different CI shards. Any
argument that narrows the run, such as a path or `-t`, keeps it in one process.
Tests that use the checkout's own `dist/` run together in a separate process
(`SHARED_DIST_FILES`), because two builds at once delete each other's output.
A new file works without an entry. When a file becomes slow, set its entry to
its worst time across the CI systems; a local measurement does not show how slow
`pwsh` is on Windows.

### Determinism: prefer `simulateTicks` over `countCommits`

For asynchronous process tests, await a fixture-owned process-start promise
before asserting active-process cancellation. A persisted download `running`
lease precedes stream resolution and process registration; it is not a process
readiness signal. A synchronous spawn acknowledgment resumes its awaiting test
only after the production call finishes registering the returned handle. Keep
pre-registration cancellation tests separate from active-process tests.

The polling helper in `apps/cli/test/support/wait-until.ts` accepts both `now`
and `tick`. Inject both when testing its deadlines, advance the clock from the
tick, and assert predicate/tick behavior rather than elapsed wall time. Exercise
readiness exactly at the deadline to cover the final predicate check. Ordinary
callers retain the real clock, bounded polling, and descriptive timeout errors.

`countCommits` uses real `setTimeout`, which is sensitive to CI load. The same
property — "this surface commits at most N frames in a window" — is usually
provable with `simulateTicks` instead, with no time dependence. Keep
`countCommits` available for manual or deliberately real-time probes, but do
not add it to default unit tests without a reason that `simulateTicks` cannot
cover.

### Wiring `act`

The harness sets `IS_REACT_ACT_ENVIRONMENT = true` at the top of
`render-capture.ts` and wraps every mount / unmount / rerender / resize /
stdin-enqueue path in `act(...)` so React 19 state updates flush inside the
test boundary. The harness also installs a `setInterval` shim during
`simulateTicks` so interval-driven components advance exactly once per round.

If a new test introduces an "An update to X inside a test was not wrapped in
act(...)" warning, the fix is to either drive the update through the harness
(use `stdin.enqueue`, `simulateTicks`, or `rerender`) or wrap the raw update
in `act(() => { ... })` at the call site. Do not silence the warning with a
`process.stderr.write` filter.

## Audit-Driven Test Inventory

The shell test suite was audited and the gaps closed. The most recent pass
added the following tests and removed the following dead tests.

### Tests added in the audit pass

| File                                                                    | What it covers                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/cli/test/unit/app-shell/render-capture.test.tsx` (extended)       | `render()` + `simulateTicks()` + `act()` wiring; the previous real-time `countCommits(Flickering)` test was timing-dependent, replaced with a deterministic 6-commit assertion.                                   |
| `apps/cli/test/unit/app-shell/input-router.useinput.test.tsx`           | First test to drive `useInput` through the harness. Asserts the router wires through correctly: Ctrl+C → hard-global, `/` in command-palette context → palette, `/` in text-input context → open-command-palette. |
| `apps/cli/test/unit/main-args.test.ts` (extended)                       | `--jump` / `--quick` / `-q` / `--continue` / `--history` / `--offline` parsing and invalid-input fallthrough.                                                                                                     |
| `apps/cli/test/unit/app-shell/help-overlay.test.tsx`                    | The "no-drift" contract from `keybindings.ts:7-9`: every live binding label is rendered in some tab, no hard-coded copy can reappear, and `HELP_TABS` matches the registry order.                                 |
| `apps/cli/test/unit/app-shell/post-play-h.useinput.test.tsx`            | P0-2 regression: `h` from the post-play surface routes to `onResolve("history")`; Ctrl+H does not; overlay-blocked `h` is dropped.                                                                                |
| `apps/cli/test/unit/app-shell/command-registry.coverage.test.ts`        | Every command id is reachable from at least one surface; aliases are globally unique; picker overlays only expose `diagnostics` + `help`.                                                                         |
| `apps/cli/test/unit/app-shell/resize-blocker.test.tsx`                  | The 60-col / 20-row blocked breakpoint, ResizeBlocker surface, and the resize-sequence harness path.                                                                                                              |
| `apps/cli/test/unit/app-shell/library-repair.test.ts`                   | B11: missing/invalid-file artifacts surface a status, a group issue count, and a footer explainer that tells the user to press `x` and re-add via `/download`.                                                    |
| `apps/cli/test/unit/app-shell/loading-shell-runtime.test.ts` (extended) | `shouldShowStallRecoveryPrompt` for the eternal-spinner case (no fallback, not cancellable, ≥ 20s).                                                                                                               |

### Tests removed in the audit pass

| File                                                        | Why it was removed                                                                                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/cli/test/unit/app-shell/checklist-shell.test.ts`      | Removed — 6 lines; tested only that `useLineEditor` is importable.                                                                                                                                  |
| `apps/cli/test/unit/app-shell/discover-shell.test.ts`       | 12 lines; tested a type alias, not behavior. The underlying `DiscoverShell` was also deleted (446 lines of dead code; the help overlay and setup tips advertised it but no caller ever mounted it). |
| `apps/cli/test/unit/app-shell/loading-shell.test.ts`        | Removed — 23 lines; tested `formatLoadingProviderLine` for 3 trivial cases. The same helper is covered more thoroughly by `loading-stage-mapping.test.ts` and `loading-shell-runtime.test.ts`.      |
| `apps/cli/test/unit/app-shell/loading-shell-layout.test.ts` | Removed — 13 lines; same helper as the file above, but only with different test data.                                                                                                               |

The audit was conservative on removals: anything that asserted non-trivial
behavior on a real exported helper was kept. The four files above were the
only ones where the audit was unambiguous; the remaining 292 files were left
untouched.

## Core Principles

- test behavior, not incidental implementation structure
- prefer deterministic tests over integration theater
- isolate volatile network and provider drift behind fixtures and contracts
- keep slow or brittle end-to-end behavior out of the critical path unless it validates something no lower layer can
- test staleness by driving generations, not by racing timers: playback work is
  stamped with `{ process, cycle }`, so a "late event from a replaced session"
  test sets an older generation and asserts the state did not move. Deferred
  promises resolved in a controlled order beat `setTimeout` for the same reason.

## Testing Pyramid For This Repo

### 1. Pure unit tests

Best target for:

- reducers and state transitions

- command availability logic
- recovery policy selection
- metadata mapping
- cache TTL and eviction logic
- formatting helpers
- provider ranking logic

These should be the cheapest and most common tests.

### 2. Service and contract tests

Best target for:

- `provider-resolution-service`
- `capability-service`
- `setup-guardrail-service`
- diagnostics report generation
- image preview state machine logic
- metadata caching behavior

Mock slow or external boundaries and assert on contract behavior.

### 3. Fixture-driven provider tests

Best target for:

- provider parsing and extraction rules
- subtitle inventory parsing
- quality / dub signal extraction
- network finding interpretation
- mirror inventory modeling

Use redacted stored fixtures whenever possible:

- HTML snapshots
- JSON payloads
- manifest samples
- simplified network traces

Do not require live sites for the default test path.

### 4. Focused integration tests

Best target for:

- shell event flow through one important interaction
- setup blocker to install-flow transitions
- overlay stack behavior
- playback handoff state transitions
- queue claim → fake-player `playback-started` ack → rollback / crash restore

Keep these few and high-signal.

**Queue playback lifecycle** (`apps/cli/test/integration/queue-playback-lifecycle.test.ts`):

- Uses a deterministic fake `PlayerService` plus the Ink `render-capture` harness
- No live providers
- Proves: manual claim/ack, auto-next exact ID + absolute anime identity, failed
  launch rollback (same row/position), crash leaves `in-flight` recoverable,
  restart restores that row first, shell returns to Up Next after playback

```sh
bun run --cwd apps/cli test:file -- test/integration/queue-playback-lifecycle.test.ts
```

#### Native installer Docker smoke

For install/upgrade/uninstall lifecycle, use the isolated Docker harness under `apps/cli/test/docker/native-installer/`:

```sh
bun run test:installer:docker
```

- Builds `linux-x64` + `linux-x64-musl` binaries and serves a **mock GitHub Release** from a temp dir
- Runs `install.sh` → `kunai upgrade` → `kunai uninstall` inside Debian (glibc) and Alpine (musl)
- Uses `HOME=/tmp/kunai-home` only — never reads or writes the host's `~/.config/kunai` or `~/.local/bin`
- Skipped in default unit runs unless `KUNAI_INSTALLER_DOCKER=1` (set by CI `installer-docker` job)

**CI job order** (`.github/workflows/ci.yml`):

1. `changes` — path filter (`cli` vs `installer`)
2. `fmt`, `lint`, `typecheck`, `test` — separate jobs, always
3. `build-binaries` — linux glibc + musl when `cli` or `installer` paths change; uploads artifact
4. `installer-docker` — only when `installer` paths change; reuses binaries artifact, caches Docker images, runs `run-local.sh --skip-build --skip-image-build`

Local equivalent: `KUNAI_INSTALLER_DOCKER=1 bun run test:installer:docker`

**PowerShell installer dry-run** (`apps/cli/test/integration/install-scripts-pwsh.test.ts`; activation, PATH, and package-manager cases are in `install-scripts-pwsh-lifecycle.test.ts`):

- Spawns `pwsh -File install.ps1 -DryRun` (no downloads, no sandbox directories)
- Localhost release fixtures cover empty assets and missing `SHA256SUMS` entries
- PATH-conflict remediation is extracted from `Get-PathConflictRemedy` so Linux CI
  covers bun/npm/pnpm/yarn/scoop/choco/winget mappings; the full installer PATH
  diagnostic still runs on Windows
- Download progress helpers (`Format-ByteSize`, `Write-DownloadProgress`) are
  extracted the same way; `Invoke-BoundedDownload` is gated to wipe a failed
  transfer instead of drawing 100%
- Portable Windows helpers (`Install-PortableYtDlp`, `Install-PortableCurlImpersonate`)
  are extracted and run against a localhost fixture: verified `yt-dlp.exe` plus a
  `curl_chrome*.bat` tarball land under `KUNAI_DATA_DIR/deps`, a checksum mismatch
  leaves no dest and prints `winget install --id yt-dlp.yt-dlp -e`, and an
  already-present dest skips the download. Isolate PATH so a host yt-dlp cannot
  short-circuit the install. Override bases with `KUNAI_YTDLP_RELEASE_BASE` /
  `KUNAI_CURL_IMPERSONATE_RELEASE_BASE`; never point the probe at a live profile.
  Wrapper-dir identity is `realpath` of both sides: Windows GitHub runners
  expand `RUNNER~1` to `runneradmin`, and macOS rewrites `/var` to `/private/var`
  while pwsh keeps `/var`
- Helper functions and the script-scope constants they close over are both
  extracted from `install.ps1`, never restated in the probe — a re-implemented
  copy tests itself and lets the shipped one drift
- The HTTP/2 curl prompt has its own case driving `Install-OptionalDeps` with
  curl-impersonate reporting installed: an impersonate build must not suppress
  it, because the HLS relay spawns the literal `curl`
- The locked-dest case skips as uid 0 as well as on Windows. `chmod 0o500` is
  not a lock for root, so the fail-closed branch would never be reached and the
  test would pass without asserting anything
- Skipped when `pwsh` is not installed (same pattern as Docker tests); CI `installer-lint` / Windows jobs cover pwsh

**Bash installer fixtures** (`apps/cli/test/integration/install-scripts.test.ts`):

- `--dry-run` must not create `KUNAI_BIN_DIR` / data / config directories
- Incomplete release assets fail with empty-asset / missing-checksum messages and npm|bun|source|pinned-version recovery copy
- Optional-dep consent: a run with no TTY / `--yes` / `--dry-run` prints
  `Run this to install them:` once and never `This will run` — that verb is
  reserved for the TTY prompt that actually offers to spawn the package manager

**Full cross-compile (all 10 targets)** — not on every PR (too slow). Use:

- **Release** workflow `binaries` job after a real npm publish (authoritative)
- **`.github/workflows/build-binaries.yml`** — weekly cron + `workflow_dispatch` + pushes that touch build scripts

```sh
bun run build:binaries
bash apps/cli/scripts/verify-release-binaries.sh
```

### 5. Visual CLI tapes with VHS

Best target for:

- browse shell snapshots
- help and diagnostics overlays
- command palette discoverability
- series and anime playback walkthroughs (`test:vhs:playback`), a typed
  fixture session rather than a live provider run
- before and after UX comparison for major shell redesign passes

Use VHS for terminal UX capture and review, not as the only proof that behavior works.

Every tape launches through `apps/cli/test/vhs/isolated-kunai.sh` (the CLI, or
`--harness <script>` for a fixture harness). The recorder shell is not a
`bun test` worker, so the preload's real-profile guard does not cover it; the
wrapper redirects HOME, XDG, APPDATA and TMPDIR into a sandbox with
analytics unset, and removes it on exit. VHS can kill the
wrapper before its trap runs when a tape ends mid-program, so each sandbox
records its owner PID and the next launch sweeps sandboxes whose owner is gone.
`apps/cli/test/unit/architecture/vhs-tape-isolation.test.ts` fails a tape that
launches anything else, checks each CLI tape's `Wait+Screen` text still exists
in `src/`, and runs the wrapper to prove the redirect, the cleanup and the sweep.

For this repo, treat VHS as the primary CLI e2e medium for visual flows.
Plain non-TTY process tests are often misleading for Ink UIs, so prefer:

- deterministic state tests for behavior
- VHS tapes for visible terminal UX
- live smoke scripts for provider/network reality

### 6. Manual or opt-in live verification

Reserve for:

- real provider drift checks
- image backend verification
- Playwright site behavior that cannot be responsibly frozen in fixtures

These should support development, but should not be the only form of safety.

Live provider smokes are intentionally excluded from CI, Husky hooks, and `bun run test`.
Run them only as an explicit release-candidate or provider-drift check. Each script must use
an isolated temporary XDG profile and print that profile in its JSON output so it never touches
the developer's real Kunai config, data DB, or cache DB.

The release gate for deterministic checks, provider smokes, Discord presence smoke, and manual
mpv playback is tracked in [release-reliability-gate.md](./release-reliability-gate.md).

Do not loop live smokes while iterating on a provider. Use fixture payloads, mocked fetch ports,
and provider contract tests for repeated runs, then perform one focused live smoke when the
deterministic seam is already green.

Android handoff has its own physical-device smoke and is likewise opt-in:

```sh
KUNAI_ANDROID_HANDOFF_PLAYER=vlc \
KUNAI_ANDROID_HANDOFF_URL="<direct-test-media-url>" \
KUNAI_ANDROID_HANDOFF_BINARY="$(realpath ./apps/cli/dist/bin/kunai-android-arm64)" \
bun run test:live:android-handoff
```

Run it only inside Android/Termux. The harness creates an isolated temporary
HOME/XDG profile, requires an explicit compiled binary path, refuses desktop
hosts and roots inside the real profile, and prints compiled entrypoint,
binary/runtime, TTY, SQLite WAL/reopen, player, and launcher evidence. A green
launcher smoke proves only that Android accepted the intent; provider playback
qualification is a separate, device-level record.

### 7. Agent verification loop (`apps/cli/test/agent/`)

Best target for:

- "does the feature actually work for a user" — real keystrokes in, rendered
  frame out, SQLite/config truth checked in the same run
- wiring claims that sit between unit tests and VHS tapes (a key reaching a
  reader that commits a row)
- bug reproductions that need a narrated, reviewable artifact instead of a
  boolean

Two drivers share one sandbox model (seeded throwaway profile via
storage-root env, fixture providers + fixture search, optional fake-mpv shim,
`ProfileInspector` reading SQLite/config directly):

- **L2 `bun run agent:drive`** — stateless replay against the real `AppRoot`
  and `SessionController` in-process. `session.relaunch()` is an in-process
  restart, not a second loop on the container just shut down: it quits,
  releases that container (player, IPC, databases), and boots a new container
  on the same profile directory. `beforeMount` runs only on the first boot —
  a real restart would not re-seed — so a row written into the profile stays
  visible because the directory is the same one. `--keys` replays literal text, named keys
  (`<enter>`, `<esc>`, …), `<wait:TEXT>` for human-paced surface waits, and
  `<wait-config:key=value>` for debounced config writes. `--show` prints
  frame/keys/history/queue/config/tables/delta/journal; `--evidence` writes
  the bundle; `--verify-citation` re-checks a quoted claim against captured
  artifacts.
- **L3 `bun run agent:session`** — a held tmux session running real
  `src/main.ts` under a real PTY. `start` / `see` / `do` / `wait-for` /
  `inspect` / `report` / `relaunch` / `stop` / `keys`. `see` is
  `capture-pane` — the actual rendered screen — and `relaunch` is a
  first-class verb (quit, reboot the same profile, prove state survived).
  Linux/macOS only; tmux missing is a loud failure, not a skip-pass.

Wait predicates share a grammar: text is a literal substring unless wrapped in
`/…/`, which compiles a RegExp (`[\s\S]` spans lines). `keys` (or
`--show keys`) extracts the `[key]` hints a surface advertises — build a key
plan from that list instead of guessing. `dispose()` replays the real quit
sequence and resends Esc on a cadence through the settle window — cancel keys
dropped into an overlay's input-attach gap are a real UX hazard the harness
survives the way a user does. A phase still parked at the deadline is recorded
as a `forced-stop` journal finding, not silently abandoned.

Neither driver can see a graphics escape: tmux drops APC sequences, and the
in-process driver has no TTY, so the companion resolves to `off` there. The
picture tier is covered by `apps/cli/test/agent/kanna-presence.test.ts`, which
runs the real `main.ts` under a bare PTY as if inside kitty and reads back the
bytes it wrote — which commands, how many animation frames per pose, none at all
with her switched off or in plain mode, and a delete for every image id on
exit. Bytes say what was sent, not what a terminal drew; the eyes-on check is
`bun run --cwd apps/cli test/harness/kanna-gallery.tsx` in a real Kitty or
Ghostty window.

The fixture provider resolves in a microtask, so a surface that exists only
while providers are being tried is on screen for less than a frame.
`KUNAI_SMOKE_RESOLVE_HOLD=<path>` parks every fixture resolve until that file
exists: read the frame you came for, then create the file. It is a gate, not a
delay, so nothing races a clock.

`KUNAI_REAL_MPV=1` opts into real playback: the harness serves a generated
mp4 over `Bun.serve`, remaps a fixture stream URL via `KUNAI_SMOKE_MEDIA_BASE`,
and proves playback with two independent witnesses — mpv IPC `time-pos`
advancing AND Kunai's own `history_progress` row. CI runs it on pushes to
main (the `agent-real-mpv` job installs mpv/ffmpeg/tmux); elsewhere absence
prints a skip line. The Test job runs `bun run test:agent` on PRs — L2 is in-process,
no external tools needed. `onboarding.test.ts` drives a real first
session over tmux (fresh seed → search field → `/quit`, with `analytics` still
`unset`) and self-gates on `Bun.which("tmux")`.

The real-mpv local-transition test waits for the subscribed `pause=true`
property before issuing its first unpause command. An open IPC pipe alone
does not establish that cold-start mpv has processed its subscriptions. Keep
the normal IPC command deadline; native readiness is an event boundary,
not a sleep or an enlarged command timeout.

Rules that make the loop trustworthy:

- every claim cites captured evidence — no quote, no verification
- the profile is always a throwaway; `storageRootEnv` sets the full environment
- analytics stays off; `assertPrivacyClean()` rejects a present `installId`
  without echoing its value
- a frame that renders before its input handlers attach is real UX truth —
  wait on the surface (`<wait:>`), don't retry keys blindly
- a frame that says "applied" while the file stays unchanged is a deferred
  write or a silent no-op — wait on the backend (`<wait-config:>` /
  `waitForBackend`) before concluding either way

The agent-facing recipe lives in `.agents/skills/verify-kunai/SKILL.md`;
scenarios in `test/agent/wiring.test.ts` are the regression-shaped subset.

The independent mobile application uses a stricter two-part gate. Its default
unit/integration suites build and scan both platform artifacts, execute the
Android bundle under real Node, and exercise the iOS fake host. Physical work
is manual; the opt-in command validates exactly one Android and one iOS
URL-free evidence row against generated artifact-set metadata:

Portable bundle, metadata, and Node assertions run on every contributor host.
Windows visibly skips only the POSIX executable-mode and a-Shell launcher
checks; Linux/macOS and the physical iPhone procedure own those shell-specific
claims.

```sh
bun run test:live:mobile-host-proof -- \
  --metadata apps/mobile/dist/mobile-build-meta.json \
  --evidence /path/to/android.json \
  --evidence /path/to/ios.json
```

The validator rejects unknown or sensitive fields, wrong versions/targets/set
digests, non-physical or duplicate/missing rows, and every failed observation.
Android ARM64 Termux and physical iPhone a-Shell mini procedures are owned by
[mobile-device-lab.md](./mobile-device-lab.md). A green cross-build,
fake-host run, launcher exit, or intent acceptance must not become a platform
support claim.

## Non-Flaky Test Rules

- avoid real timers unless the timer behavior itself is under test
- prefer fake clocks or extracted debounce policies
- avoid asserting on animation timing minutiae
- avoid relying on remote network conditions
- avoid terminal-size assumptions without explicitly controlling dimensions
- do not couple tests to unordered object iteration or unstable logging text

## What To Test For Shell Work

When changing shell behavior, focus on:

- launch arg parsing and bootstrap route selection
- hands-off search with `--jump` / `--quick`
- continue/resume target selection from local history
- history startup surface behavior
- offline library versus downloads queue routing
- command routing and availability
- overlay open/close rules
- focus retention
- resize degradation rules
- preview pane collapse rules
- companion pane selection behavior
- loading states:
  - empty
  - loading with previous data
  - ready
  - partial
  - error

## What To Test For Provider Work

When changing providers, focus on:

- title and episode mapping
- iframe/embed chain interpretation
- candidate stream inventory extraction
- subtitle track extraction
- quality and dub metadata extraction
- referer/header requirements
- rejection reasons for unusable candidates
- diagnostics output for failure stages

Prefer dossier-backed fixtures over hand-built guesses.

## What To Test For Data And Cache Work

- stable vs volatile data separation
- TTLs per data class
- LRU or eviction policy
- stale-while-revalidate behavior if introduced
- cancellation and deduplication of in-flight work
- bounded memory behavior

## Test Data Discipline

- keep raw sensitive provider artifacts out of durable fixtures unless scrubbed
- prefer redacted or reduced fixtures that still exercise the parser
- link provider fixtures to the provider dossier where practical
- keep sample cases for movies, series, anime, subtitles, dub/audio, and multi-source cases

## Recommended Outcomes By Change Type

| Change type                    | Minimum useful tests                                                       |
| ------------------------------ | -------------------------------------------------------------------------- |
| New shell command or overlay   | state / reducer tests + one integration flow                               |
| Responsive layout rule         | deterministic layout-state tests                                           |
| Cache change                   | pure policy tests + service contract tests                                 |
| New provider                   | dossier + fixture-backed extraction tests + one integration path if needed |
| Subtitle or quality extraction | fixture-backed parser tests                                                |
| Diagnostics/report change      | contract tests for redaction and output shape                              |

## Release Reliability Gate

Default release checks stay deterministic and do not hit live providers or Discord:

```sh
bun run typecheck
bun run lint
bun run fmt:check
bun run test
bun run pkg:check
bun run build
```

Opt-in release-candidate smoke, run only when provider traffic is acceptable:

- one live provider smoke per active engine/provider family, using isolated XDG data/cache paths
- one real mpv playback smoke when playback, source switching, or auto-next changed
- Discord Rich Presence smoke only when presence code/config changed
- `/export-diagnostics` smoke after recovery/cache/download diagnostics changed

## Reliability-Seam Expectations

- Fire-and-forget async work must be routed through a background-task guard or have a local cleanup-only comment.
- Recoverable cache/provider/presence failures should record redacted diagnostics while preserving playback when possible.
- Source refresh tests must prove that voluntary refresh cooldown does not block broken-stream recovery, and that a failed fresh lookup can keep the current cached stream instead of stalling playback.
- Storage maintenance tests must seed durable user tables and disposable cache tables together, then prove automatic maintenance only prunes cache-class rows.
- Fake mpv IPC lifecycle tests cover app-side orchestration only; keep one manual real-mpv smoke for release candidates that touch playback.
- A live mpv timeout fails the configured frame-budget check; it does not establish that zero frames decoded. Keep partial decode evidence separate from a completed playback qualification.
- The opt-in real-player tier (`KUNAI_REAL_MPV=1 bun run test:cli:file real-mpv.test.ts`)
  drives the real CLI in tmux, observes advancing mpv IPC time, and checks the
  same profile's history row. The media/profile remains under the isolated
  storage roots; IPC uses a separate, uniquely created 0700 sandbox under
  `/tmp` on Linux/macOS so nested CI or macOS temp paths cannot exceed the Unix
  socket path limit. Both normal shutdown and failed startup remove only that
  owned IPC sandbox. This fixture proof does not qualify live providers or devices.
- Live provider and Discord smokes are opt-in and must not be added to `bun run test`, CI, or Husky.

## Manual Smoke Matrix

See also [e2e-regression-matrix.md](../.archive/docs/e2e-regression-matrix.md) for the post-play convergence release gate scenarios.

Use these after meaningful shell or startup-route changes. They are not replacements for unit tests; they verify the real terminal experience.

| Flow                  | Command                                           | Expected first thing to verify                                       |
| --------------------- | ------------------------------------------------- | -------------------------------------------------------------------- |
| Interactive shell     | `bun run dev`                                     | Home/search shell opens and `/` command palette works                |
| Search results        | `bun run dev -- -S "Dune"`                        | Results load; playback does not auto-start                           |
| Search auto-pick      | `bun run dev -- -S "Dune" --jump 1`               | First result is selected and playback flow starts                    |
| Quick search          | `bun run dev -- -S "Dune" -q`                     | Same first-result behavior as `--jump 1`                             |
| Anime auto-pick       | `bun run dev -- -a -S "Attack on Titan" --jump 1` | Anime provider mode is active before title selection                 |
| Continue latest       | `bun run dev -- --continue`                       | Newest unfinished local history entry is chosen before provider work |
| History first         | `bun run dev -- --history`                        | History picker opens at startup                                      |
| Offline library first | `bun run dev -- --offline`                        | Completed local downloads picker opens, not the queue manager        |
| Queue manager         | In shell: `/downloads`                            | Queued/running/failed jobs are primary                               |
| Offline library       | In shell: `/library` or `/offline`                | Completed playable downloads are primary                             |
| Offline playback      | In `/library`: select a ready episode             | mpv starts from the local file; no provider fallback/resolve appears |
| Offline repair        | In `/library`: check/delete a missing artifact    | UI explains repair/re-download instead of silently going online      |
| Update panel          | In shell: `/update`                               | Manual guidance appears; no install command runs                     |
| Diagnostics export    | In shell: `/export-diagnostics`                   | Redacted support bundle is written locally                           |

`-S "Title"` alone is a search/results smoke test. Use `--jump N` or `-q` when the intent is to smoke-test hands-off playback.

## Implementation Advice

If something is painful to test, treat that as design feedback.

Prefer to extract:

- pure selectors
- state reducers
- policy functions
- parsing functions
- contract adapters

before writing tests that mock half the world.

## Structure Overhaul Gate Chain

When landing structural or cross-cutting refactors, run this gate in order before advancing to the next phase:

```sh
bun run typecheck
bun run lint
bun run fmt:check
bun run test
```

Packaging-affecting work also requires:

```sh
bun run build
bun run pkg:check
```

Optional non-blocking coverage baseline (track improvement, not hard thresholds yet):

```sh
bun run test:coverage
```

Committed layout goldens under `apps/cli/test/__captures__/` are asserted in
`golden-captures.test.ts` (shape) and re-rendered and diffed byte-for-byte in
`golden-captures-live.test.tsx` — a committed capture with no producing harness
fixture is dead weight, so every family must be regenerable. Refresh captures
via harness scripts such as `bun run --cwd apps/cli capture:settings`.

### Test quality rules for refactors

- Assert runtime behavior, not source substrings (except intentional architecture/doc drift guards).
- Prefer real backends: `createIsolatedContainer`, temp SQLite, provider fixtures.
- Mock only external boundaries (`fetch`, `Bun.spawn` for mpv/yt-dlp, live sites).
- Stubbing `globalThis.fetch` is not enough for `fetchGuardedStreamTarget`: it
  DNS-checks only the platform `fetch` captured at module load. Pass a distinct
  `fetchImpl`, or expect the stubbed global to skip DNS. Do not let unit tests
  depend on how `example.com` or a CDN name resolves on the host.
- `npm-launcher.test.ts` needs a real Node on PATH. `bun run` / turbo expose a
  `node` symlink to Bun; under that shim `require.resolve` finds the optional
  `@kitsunekode/kunai-<target>` package and the tests spawn the compiled app
  instead of the vendor stand-in. Skip when `node` is Bun; CI installs Node.
- Capability-notice persistence tests pass the dependency probe's lookup and
  filesystem seams through `checkDeps`; they never execute host curl or replace
  the shared mpv-discovery export. Dedicated probe/discovery tests own those
  executable checks.
- Use `simulateTicks` from the render harness instead of real timers in unit tests.
- TDD on rewrite: write the new behavior test first, then delete brittle guards.

For CLI UX:

- prefer VHS tapes over brittle pseudo-interactive assertions when the real need is visual review
- prefer deterministic state tests over VHS when the real need is behavior confidence

## Automated PR review

CodeRabbit configuration belongs in `.coderabbit.yaml` and must validate against
[its published schema](https://coderabbit.ai/integrations/schema.v2.json). Tool settings
are nested under `reviews.tools`; a root-level `tools` object is ignored by the bot.
`reviews.auto_review.base_branches` includes `.*` so stacked PRs targeting feature
branches are eligible alongside default-branch PRs. `reviews.fail_commit_status`
reports review errors as failures instead of successful checks.

A successful bot status is not evidence of a completed review: inspect the review
or walkthrough for skipped-review and configuration warnings. Draft and explicitly
excluded-title rules still apply. This configuration enables reviews; it does not
make them required by branch protection or prove that a hosted review ran.

### Sync default-budget wiring

The default-budget case in
`apps/cli/test/unit/services/sync/sync-drain.test.ts` uses a real migrated
in-memory SQLite outbox. It retains the production service defaults and checks
that one pass claims the expected rows and clears the queue. That assertion does
not require disk durability or WAL contention; the other drain cases continue
using file-backed databases. Keep native filesystem/lifecycle qualification in
its owning tests rather than relying on a wiring test's wall-clock budget.

## Automated analytics isolation

The CLI test preload, shadow-profile helper, manual sandbox and native Docker
smoke force `DO_NOT_TRACK=1`. Every hosted workflow also sets it and Turbo
preserves it in strict tasks. Tests must not mint countable production install
identities, including when `CI=0` or a fixture already has consent. Agent launch
overrides may not replace isolated roots or disable DNT. Test consent behavior
with injected in-memory configuration and fetch fixtures.

The opt-in analytics smoke requires both `KUNAI_LIVE_ANALYTICS=1` and
`KUNAI_ANALYTICS_TEST_URL` with numeric
loopback and an explicit port, refuses redirects, and awaits fixture acceptance.
A fixed synthetic UUID still counts as an install if sent to production. The
smoke establishes the local wire contract, not production deployment or counts;
its server must use disposable storage.
