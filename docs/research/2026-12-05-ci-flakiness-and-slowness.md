# CI flakiness and slowness (2026-12-05)

Internal research note. Not a user guide. The docs site only publishes `index.mdx`, `docs/users/**`, and `docs/developer/**` (`apps/docs/source.config.ts`), so this file stays off the site. Sibling research notes live under `.docs/research/`.

Read against `main` at `45e9123b0`. Sources are the workflow files, Turbo config, test scripts, and comments that record a measured failure. This pass did not execute the suite, so there is no new `turbo --summarize` timing. Durations below are the numbers already written into the workflows and `.docs/testing-strategy.md`.

Local inventory at that commit: 1,263 `*.test.ts(x)` files (988 under `apps/cli`, 928 of those in `test/unit`, 49 in `test/integration`) and about 10,514 `test(` / `it(` calls. `sleep-allow:` appears 81 times; 4 of those are fixtures inside the ratchet itself.

## What the PR gate runs

`.github/workflows/ci.yml` is the merge gate. `concurrency` cancels an in-progress PR run and does not cancel a `main` push (two main runs were lost as "cancelled" when it did).

`changes` (2 minute cap) derives path filters and the installer matrix from `scenarios.tsv`. Format, lint, typecheck, and test start without waiting for it. Windows, macOS, docs, installer, and release-script jobs wait on those filters. `CI ready` (`scripts/ci-ready.mjs`) is the aggregate: a skip is legal only when the path filter said so.

On a pull request, format, lint, typecheck, and test go through `scripts/ci-affected-run.ts`. That script dry-runs `turbo run <task> --affected --dry=json` and, when the selection is empty, runs the full task. Empty used to exit 0 having tested nothing for diffs that touch only root files (`.github/`, `install.sh`, `docs/`, `.docs/`). Root files still need `fmt:root:check`, because they are in no workspace.

CLI `test` is not one Bun process. `apps/cli/turbo.json` makes `test` depend on `test:unit` and `test:integration`. `test:integration` also depends on `build`, and root `turbo.json` makes `build` depend on `typecheck`. `typecheck`, `lint`, `fmt:check`, and every `test*` task set `cache: false`. A CLI pull request therefore typechecks inside the Test job even though the Typecheck job is already typechecking, and again in `windows-binary` and `macos-binary` (`bun run typecheck` there).

`apps/cli/package.json`:

| Script             | Command                                         | Parallelism                                               |
| ------------------ | ----------------------------------------------- | --------------------------------------------------------- |
| `test:unit`        | `bun test test/unit --timeout=20000 --parallel` | worker processes, default = CPU count (`bun test --help`) |
| `test:integration` | `bun test test/integration --timeout=20000`     | no `--parallel`; the repo treats this as serial           |
| `test:agent`       | `bun test test/agent --timeout=20000`           | separate step on the Linux Test job, commented as ~3s     |

`bun test --help` also says `--max-concurrency` defaults to 20, `--retry` exists, and `--timings` can balance `--shard` by measured file duration. No workflow passes `--retry`, `--timings`, or `--concurrency`.

Windows and macOS do not use that Turbo graph for the suite. Each OS is two jobs (`*-cli` shards plus `*-binary`), `fail-fast: false`. Each shard checks out, installs, provisions mpv, then runs:

```sh
bun run --cwd apps/cli test:unit --shard=N/2 --timeout=60000
bun run --cwd apps/cli test:integration --shard=N/2 --timeout=60000
```

Shard 1 also runs `packages/storage` test. The extra `--timeout=60000` is appended to the script, and Bun keeps the last `--timeout`, so those legs are 60s. The Linux Turbo scripts stay at the hardcoded 20s.

## Flaky suspects

Ranked by how directly the tree already records a load-dependent failure, not by how many sleeps a file contains. There is no quarantine list and no CI retry.

### 1. Linux and pre-push still enforce the 20s cap that Windows and macOS already outgrew

`ci.yml` on both OS matrices says the 60s timeout is the starvation guard from the unsharded leg: under full-suite load a different scheduling-heavy test loses the script's 20s cap each run, while a wedged test still fails. `.husky/pre-push` names the same class and points at the `install.sh` lifecycle contracts (`apps/cli/test/integration/install-scripts.test.ts`, `describe("install.sh lifecycle contract")`).

The guard does not reach the Linux job or the hook's own Turbo run.

- `ci.yml` never sets `KUNAI_TEST_TIMEOUT_MS`. Windows and macOS pass `--timeout=60000` on the `bun run` command. The Linux Test job runs `turbo run test`, whose CLI scripts hardcode `--timeout=20000`.
- Pre-push exports `KUNAI_TEST_TIMEOUT_MS` defaulting to 60000, then runs `bun run ci` or `ci:affected`. Turbo sets `TURBO_HASH`, and `apps/cli/scripts/run-default-tests.ts` exits immediately when that variable is set so the aggregator does not run the suites twice. The tasks that actually run are `test:unit` and `test:integration`, which do not read `KUNAI_TEST_TIMEOUT_MS`. The variable only changes the Turbo cache hash (`turbo.json` `env`). It changes the timeout only for a direct `bun run --cwd apps/cli test`, which is not what the hook runs.
- `packages/storage` is outside that variable on purpose (`ci.yml`: the env var only reaches the CLI runner). Its script is `--timeout=30000`. `.docs/testing-strategy.md` records one storage test at 6,428 ms on one run and 16,549 ms on the next, against Bun's old 5s default. The same section says `bunfig.toml` `[test] timeout` is ignored by Bun 1.3.14, and a per-file `jest.setTimeout` was rejected because the slow test moves.

Hypothesis: the Linux Test job and `bun run ci` still fail whichever test the scheduler starves past 20s. The failing file will keep changing. Raising the timeout again without reducing oversubscription only moves the threshold.

### 2. Ink and debounce tests that wait on the real clock

`apps/cli/test/support/wait-until.ts` documents the failure mode: the Windows agent is slower, and under `--parallel` scheduling shifts when unrelated tests are added. That is how three `DownloadService` tests went red on a branch that did not touch downloads, and how a `SyncService` drain timed out on a documentation-only change. The helper's default ceiling is 5s and it polls every 5ms via `Bun.sleep` unless the caller injects `tick`.

Files whose `sleep-allow:` reason is "the component clock is not injected" sit in the `--parallel` unit suite:

- `apps/cli/test/unit/app-shell/dwell-prefetch.test.tsx` (dwell helper; six allows)
- `apps/cli/test/unit/app-shell/settle-value.test.tsx`
- `apps/cli/test/unit/app-shell/library-input-ownership.useinput.test.tsx`
- `apps/cli/test/unit/app-shell/library-playback-handoff.test.tsx`
- `apps/cli/test/unit/app-shell/browse-suggestions.useinput.test.tsx`
- `apps/cli/test/unit/app-shell/shell-command-input-titles.useinput.test.tsx`
- `apps/cli/test/unit/app-shell/download-confirmation-shell.test.tsx`
- `apps/cli/test/unit/app-shell/download-manager-shell.test.tsx` (Ink's lone-ESC window)
- `apps/cli/test/unit/app-shell/offline-library-download-more.test.tsx`
- `apps/cli/test/unit/app-shell/root-overlay-loader.test.tsx`
- `apps/cli/test/unit/app-shell/ink-external-clear-desync.test.tsx`
- `apps/cli/test/integration/calendar-route-lifecycle.test.tsx`
- `apps/cli/test/integration/settings-analytics-consent.test.tsx`
- `apps/cli/test/integration/settings-save-failure.test.tsx`

`calendar-timezone.test.ts` already left the unit suite for this reason: spawning Bun per timezone inside `--parallel` crossed the 20s budget (280ms locally). Integration is serial, so the same work finishes quickly. That move is evidence the unit workers contend with each other.

Hypothesis: a late timer under worker load fails `waitUntil` at 5s, or the whole test at 20s on Linux, on a diff that did not touch the component.

### 3. Provider racing on the real clock

`packages/core/test/provider-cycle-racing.test.ts` has seven `sleep-allow:` comments. The file says it runs `runProviderCycle` on the real clock and that a fake-timer port is a follow-up. One case sleeps 1,500ms against `hedgeDelayMs: 10` and `candidateTimeoutMs: 2_000`. If the runner stalls before the slow candidate is scheduled, "slow" can finish inside the hedge window and the winner flips.

`packages/core/test/core.test.ts` hedges a 5,000ms primary against a 20ms sibling (`hedgeDelayMs: 30`) and asserts `Date.now() - started < 2_000`. The comment says a sequential fallback would have waited out the primary. A stalled event loop can also blow the 2s assertion while the hedge logic is fine. `packages/core` test is `bun test test` with no `--parallel` and no 20s override, so these sleeps are paid serially inside `turbo run test`.

### 4. Activation lock and installer children

`apps/cli/test/unit/services/update/native-installer/activation-lock.test.ts` (six allows) polls `Date.now()` because the lock has no clock seam, holds the lock with real sleeps so overlap is observable, and drives cross-process children with 15s handshake deadlines. `apps/cli/test/support/future-clock.preload.ts` skips this file and the version-lock suite: they age locks by `Date.now() - stat.mtimeMs`, and a process-local clock cannot move kernel mtimes, so every lock looks 180 days stale.

Related wall-clock holds:

- `apps/cli/test/unit/services/update/run-install-ownership.test.ts`
- `apps/cli/test/unit/services/update/native-installer/migrate-flat-install.test.ts`
- `apps/cli/test/unit/services/update/native-installer/download.test.ts` — `downloadToFile` enforces `totalDeadlineMs` on the wall clock; the stub has to outlast part of the budget
- `apps/cli/test/integration/install-scripts.test.ts` and `install-scripts-pwsh.test.ts` — real installer children
- `apps/cli/test/integration/npm-launcher.test.ts`, `process-shutdown.test.ts`

`.release/integration-and-test-safety-2026-10-25.md` records a hosted Test failure of the updater stall/retry case on `ba7d86274` (6,639 passes, one failure). That one was a real timer bug (the stall timer ran during local disk IO), not a rerun. The same note's "6,642 parallel CLI unit tests" is an older count; the tree is larger now.

Hypothesis: lock and download tests fail when the machine cannot meet a wall-clock deadline, especially on the Windows shard that also runs storage. They are the right tests to read first when a shard dies at `--timeout`, and the wrong tests to quarantine, because several of them have already caught product bugs.

### 5. Real mpv, only on the machines that have it

The Linux Test job installs a yt-dlp stub and does not install mpv. These integration tests skip unless `Bun.which("mpv")` (and ffmpeg, for the decode gate) succeeds:

- `apps/cli/test/integration/video-decode-readiness-native.test.ts`
- `apps/cli/test/integration/stream-recovery-native.test.ts`
- `apps/cli/test/integration/mpv-ipc-endpoint-native.test.ts`
- `apps/cli/test/integration/persistent-mpv-local-transition-native.test.ts`
- `apps/cli/test/integration/live-subtitle-picker.test.tsx`

They run on the Windows and macOS shards, which provision mpv, and the real-mpv agent tier runs only on `main` (`KUNAI_REAL_MPV=1` after apt). `apps/cli/test/unit/infra/player/persistent-mpv-session-harness.test.ts` sleeps 400ms to outlast a real 100ms reconnect backoff. The comment says a shorter wait proves nothing on a loaded runner. That test is in the parallel unit suite on every OS.

Hypothesis: mpv IPC and decode tests fail on the OS shards when process or socket startup exceeds the poll budget, and the 400ms unit sleep fails open (asserts too early) or burns worker time when the suite is packed.

### 6. Shared process state that has already raced once

`apps/cli/test/unit/services/providers/youtube-playback-options.test.ts` records that `bun test --parallel` shares the process-global YouTube provider slot across files, so a sibling `configureYoutubeProvider({})` dropped a token between write and assert. The test now passes config into the reader. The slot is still global; a new test that only calls `configureYoutubeProvider` can revive it.

`apps/cli/test/integration/calendar-timezone.test.ts` records that setting `process.env.TZ` in-process is not hermetic: the runtime caches the zone, restoring the variable does not undo it, and unrelated date tests fail. It uses one subprocess per zone.

`apps/analytics-ingest/scripts/test-postgres.ts` forces `--max-concurrency 1` because file order is not a contract: two files writing `first_seen` for the same id change lifetime counts depending on which file runs first. The CI job also fails if any case skips. A green run with 82 pass / 33 skip has been measured when the database never came up (`ci.yml`).

`apps/cli/test/helpers` preload isolates `KUNAI_CONFIG_DIR` per `--parallel` worker and fails the run under `CI=true` if the scratch temp dir leaks (`.docs/testing-strategy.md`). That is a real shared-machine hazard, already guarded.

### 7. Not PR flakes, and easy to misread as ones

These go red because the network or the calendar moved. They are scheduled evidence, not merge gates. Retrying them hides the signal the workflow text says to keep.

- `.github/workflows/provider-matrix.yml` — weekly live matrix, 30 minute cap. "A red run is the alert — the fix is a code update, not a retry." Cloudflare 403s were being parsed as empty anime results.
- `.github/workflows/allmanga-crypto-canary.yml` — daily. Upstream rotates crypto about monthly. Failure opens or updates one issue.
- `.github/workflows/time-rot-sweep.yml` — Mondays, `test:future`, clock +180 days. "The serial suite under the preload takes several minutes and its failures are informational." The preload names three past incidents: the prune-clock bomb, the stats-service window, and the sync retry wake. A test that freezes an injected clock at a date literal while production reads `Date.now()` is green on the day it is written and red months later on an unrelated PR.
- `.github/workflows/installer-matrix.yml` — nightly full Docker matrix, not the PR subset.

Documented false greens, already closed, that looked like flaky or missing CI: yt-dlp resolve tests passing because the binary was absent (#468, now a stub); `--affected` selecting zero tasks; analytics Postgres skips; `continue-on-error` on Windows while a `kunai.exe` exited 0 and printed nothing.

## Why CI is slow

Ranked by wall-clock evidence in the tree. Job `timeout-minutes` is a hang ceiling, not a measurement, except where a comment records an observed time.

| Rank | Stage                                     | Evidence                                                                                                                                                                                                                                                                                                               | When it runs                                      |
| ---- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 1    | macOS CLI parity                          | "this job was the PR critical path (almost 10 minutes)" before the 2-way shard (`ci.yml`). Each shard still `brew install mpv` (step cap 10 min; skipping Homebrew auto-update "saves most of a minute") then runs half the CLI files (step cap 10 min). Shard 1 also runs storage (step cap 3 min). Outer cap 25 min. | CLI or installer paths, and every `main` push     |
| 2    | Windows CLI parity                        | "the PR critical path (about 6 minutes of a 10-minute run)" before the shard. mpv provision cap 8 min. Storage on shard 1 observed at 73–99s, which blew a 2 minute step, now 6 min. Suite step cap 10 min. Outer cap 25 min.                                                                                          | same as macOS                                     |
| 3    | Installer chain                           | `typecheck` (cap 15, `cache: false`) then `build-binaries` (cap 15, two Linux targets, `--jobs 2`) then `installer-docker` (cap 20 per scenario/variant, image build + scenario). Nightly matrix cap is 25–30 min per cell in `installer-matrix.yml`.                                                                  | installer path filter                             |
| 4    | Linux Test                                | Cap 20 min. Critical path inside the job is `typecheck` (uncached) → `build` → serial integration, in parallel with 928 unit files at `--parallel` = CPU count, plus every other workspace `test` task. `test:agent` adds ~3s. Not sharded.                                                                            | always; affected packages on a PR, full on `main` |
| 5    | macOS and Windows binary                  | Each runs a full `bun run typecheck` (cap is the job, 20 min) then `build:binary:host` (step cap 10 min). macOS then does an unsigned-binary install via a login shell (step cap 8 min).                                                                                                                               | CLI or installer paths, and `main`                |
| 6    | `build-cli` and docs                      | Both cap 20 min. `build-cli` needs the Typecheck job, then `bun run build`, pack check, and compiled-binary smoke. Docs runs path checks, codegen, app typecheck, lint, test, and `build:app`.                                                                                                                         | path filters                                      |
| 7    | Ten-target cross-compile                  | `build-binaries.yml`: "Full 10-target cross-compile is too slow for every PR (~5+ min)." Job cap 35 min. Weekly, manual, or when the binary scripts change. Not on a normal PR.                                                                                                                                        | scheduled / path                                  |
| 8    | Real mpv agent tier                       | Push to `main` only. "the apt install costs a couple of minutes, too heavy for every PR." Step cap 10 min.                                                                                                                                                                                                             | `main`                                            |
| 9    | Analytics Postgres                        | "observed well under a minute" for container start, two migrations, ~110 assertions. Cap 15 min is for a wedged image pull.                                                                                                                                                                                            | analytics paths, and `main`                       |
| 10   | Format, lint, typecheck as their own jobs | Caps 15 min. No duration written down. They always do real work (`cache: false`) and each pays checkout + `setup-bun-monorepo`.                                                                                                                                                                                        | always                                            |

Other costs that add runner-minutes more than wall clock, because the jobs are already parallel:

- Both shards on an OS provision mpv. Wall clock is the slower shard, billed minutes are both.
- `setup-bun-monorepo` restores `~/.bun/install/cache` (key includes OS, Bun config, lockfile) and a per-job `.turbo/cache` whose exact key includes `github.sha`, so the current commit never hits that exact key. Restore falls back to the prefix. Test, lint, format, and typecheck do not use the Turbo cache anyway (`cache: false`). The cache helps `build` and `build:binaries`.
- `ci-affected-run.ts` adds a Turbo dry run before every PR format, lint, typecheck, and test job.
- Pre-push on a branch runs typecheck, lint, format, and test one after another. The hook comment calls the full run it skips for docs-only pushes "~2min". That number is local sequential gate time, not hosted wall clock. Hosted wall clock is the slowest job, which the workflow comments put on macOS.

Sharding cut the old macOS and Windows critical paths by splitting files, not by making one file faster. `--shard=N/2` splits by file count. `--timings` exists specifically so shards balance by duration and so `--parallel` starts the slowest files first. CI does not pass it, so a shard that draws `activation-lock`, the mpv harness, or `install-scripts` can still sit near the 10 minute step cap while the other shard is idle.

## Quick wins and structural fixes

Quick wins change flags or one script. They do not re-architect the gate.

1. Give the Linux Turbo CLI scripts the same 60s cap the OS shards already pass, by appending `--timeout` where the command is built (the package scripts or the Turbo args), not by exporting `KUNAI_TEST_TIMEOUT_MS` and hoping the aggregator reads it. Fix the pre-push comment in the same change or the hook will keep claiming a guarantee it does not have. This stops starvation failures. It does not make the suite faster.
2. Record `--timings` from a `main` run and pass that file to `--shard` and `--parallel`. Bun will start slow files first and stop giving one shard the heavy installer and mpv files. First candidates to look at in a timings file: `activation-lock.test.ts`, `persistent-mpv-session-harness.test.ts`, `install-scripts.test.ts`, `provider-cycle-racing.test.ts`.
3. Pin Turbo `--concurrency` on the hosted Test job to the runner size (or lower), so ten package suites plus four unit workers are not the default accident. The workflow currently does not pass `--concurrency`. Measure before and after; less concurrency can raise wall clock if the machine was not saturated, and lower it if it was.
4. Port `provider-cycle-racing.test.ts` off the real clock. The file already calls that a follow-up. Removing the 1,500ms sleeps shortens `packages/core` and deletes an ordering flake. Same treatment for the `core.test.ts` hedge cases that assert elapsed `< 2_000`.

Structural fixes:

1. Stop typechecking four times on a CLI PR (Typecheck job, Test job via `build`, `windows-binary`, `macos-binary`). `cache: false` on `typecheck` is deliberate (a cached green was a replay, called hazard #2 in `turbo.json`). The fix is to make the binary jobs and the Test job consume the Typecheck job's success instead of running `tsc` again, or to cache typecheck with an input hash the repo is willing to trust. Those are different designs; the comment in `turbo.json` forbids the naive cache.
2. Shard the Linux CLI suite across jobs the way macOS and Windows already do, after timings exist. Today the largest suite is the unsharded one, and it runs behind an uncached typecheck and a build.
3. Inject clocks into the Ink debounce hooks (`useDwellPrefetch`, settle-value, the ESC disambiguation window) so those unit tests stop using `sleep-allow:`. The ratchet in `no-real-test-sleep.test.ts` already requires a reason; the reasons are "no clock seam", which is the structural gap.
4. Keep `test:integration` depending on `build`. The comment in `apps/cli/turbo.json` says two integration tests spawn a build into the shared `dist/` (`release-build`, `npm-pack-guard`). Dropping the edge brings back torn-dist failures that look like unrelated flakes.

Do not do these:

- A global `--retry`. `provider-matrix.yml` and the stall/retry postmortem both treat a red test as a signal. Retrying the 20s starvation class will go green while the timeout bug stays.
- Quarantining the activation-lock or download deadline tests. They have caught product bugs. A skip hides the next one.
- Folding `test:agent` or real-mpv into `test`. The workflow keeps them separate so a hang has its own timeout and so apt stays off the PR path.

## Monitoring

What already exists:

- Failed format, lint, typecheck, and test jobs upload `.turbo/runs/*.json` for 7 days. The Test job also uploads `ci-test.log`. Artifact names include `github.run_attempt`.
- `CI ready` rejects unexpected skips. Analytics Postgres fails if the log contains a skip count. Installer PowerShell fails if pwsh is missing rather than skipping.
- Weekly future-clock sweep and weekly provider matrix. Daily AllManga canary files one issue. None of these are rerun-until-green.
- `no-real-test-sleep.test.ts` blocks a new `Bun.sleep` / `setTimeout` / `setInterval` in tests without `// sleep-allow: <reason>`.

What to add, in order:

1. Rerun policy, written next to the 60s comment in `ci.yml`: one manual rerun is allowed only when the log is a per-test timeout (Bun's timeout, not an assertion) in a file on the sleep-allow or `waitUntil` list. An assertion failure is a regression. A second red on the same SHA is a regression even if the first was a timeout. Do not enable GitHub's automatic rerun, and do not pass `--retry`.
2. A timings artifact on the Linux Test job and both OS shards (`--timings` / `--update-timings`). That is the quarantine input: a file that is slow, not a file that failed once. Review it when the shard step passes 8 of its 10 minutes.
3. Quarantine, if a timings-plus-timeout file still flakes after the 60s Linux cap: one checked-in list, each entry a path, a date, and an issue. The list should skip only on hosted CI, expire in two weeks, and fail `no-real-test-sleep` or a sibling ratchet if the date is past. No `test.skip` in the file itself, because those rot. Empty list today is the right starting point.
4. Keep the future-clock workflow informational. Promote a single test to the PR gate only after its clock is injected; promoting the whole sweep makes every date literal a merge blocker and the workflow text already refuses that.

## Gaps in this note

No hosted run was queried and `turbo run test --summarize` was not executed, so ranks 4–6 and 10 have ceilings rather than fresh measurements. The next useful evidence is one `main` Test log plus a `--timings` JSON, not another pass over the workflows.
