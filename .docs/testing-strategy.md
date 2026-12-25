---
status: current
lastReviewed: "2026-12-25T15:20:00Z"
---

# Kunai — Testing Strategy

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Read this before you add, move or delete a test. The aim is a suite where a red
run means something broke, and a green run means it did not.

## Which tests to write

Write a test when all three are true:

- It fails when a user-visible behaviour, a stored format or a safety rule breaks.
- No other test already fails for the same reason.
- It gives the same answer on a loaded machine and an idle one.

After writing a regression test, take the fix out and check that the test fails.
Then put the fix back.

**Delete a test like these:**

- It cannot fail: it asserts that an import exists, that a constant equals
  itself, or that a call does not throw when nothing could.
- It repeats what the type checker already proves.
- It tests a library or the runtime instead of Kunai.
- It copies a source file, workflow or default value into an assertion, so every
  honest edit has to change both.
- It covers a feature that is gone.
- Another test makes the same assertion through a more realistic path.

**Keep a test like these, even if it looks odd:** it guards the real profile,
consent, credentials, a migration, a release step or a cross-process lock, or it
compares two lists that must match and live in different packages.

## Where tests live

| Folder                       | Holds                                                     | Run with                                 |
| ---------------------------- | --------------------------------------------------------- | ---------------------------------------- |
| `apps/cli/test/unit/`        | Pure logic, services with fake edges, Ink components      | `bun run --cwd apps/cli test:unit`       |
| `apps/cli/test/integration/` | Several modules, real SQLite, child processes, installers | `bun run test:integration`               |
| `apps/cli/test/agent/`       | A user's path through the real app                        | `bun run test:agent`                     |
| `apps/cli/test/live/`        | Real providers and devices. Opt-in, never in CI on a PR   | `bun run test:live:<name>`               |
| `apps/cli/test/vhs/`         | Terminal recordings for looking at                        | `bun run --cwd apps/cli test:vhs:<name>` |
| `packages/*/test/`           | Each package's own behaviour                              | `bun run --cwd packages/<name> test`     |
| `apps/mobile/test/`          | Mobile bundles and host contracts                         | `bun run --cwd apps/mobile test`         |

`bun run test` runs every package. For chosen CLI files use
`bun run test:cli:file <paths>`. Test tasks are never cached; typecheck, lint and
build are, so add `--force` when you report a fresh run.

Choose the lowest level that can catch the bug: reducer or policy function, then
service with a fake edge, then integration, then agent loop. Provider parsing is
tested against redacted fixtures, never a live site.

## Isolation

- **Never touch the real profile.** A `bunfig.toml` preload in each package that
  uses storage gives every test process its own `KUNAI_CONFIG_DIR`, home, XDG
  folders, temp folder, file credential store and `DO_NOT_TRACK=1`. Raw
  `bun test` from the repository root skips it.
- The CLI preload also compares the real profile before and after the run and
  fails if anything changed (`apps/cli/test/helpers/profile-guard.ts`).
- A script that is not a test takes its environment from `storageRootEnv()` in
  `test/helpers/storage-env.ts`. Use `applyStorageRootEnv()` only when a test
  needs a second profile.
- Do not point TMPDIR, TMP or TEMP at a folder you later delete: every later
  `mkdtemp` in that process fails. mpv's socket path must stay under 100 bytes.
- Remove the temp folders you create. With `CI=true`, a leftover fails the run.
- A test that runs `git` on a fixture builds its environment with
  `withoutGitEnv()` from `apps/cli/test/helpers/git-env.ts`. Git gives hooks a
  `GIT_DIR` that points at the real repository, and a fixture once wrote there.
- Tests for an OS credential store inject the environment and the spawn port.
- Consent tests may pass `env: {}` only with isolated config and a fake or local
  ingest. A fixed synthetic id still counts as an install if it reaches
  production. The analytics smoke accepts only a loopback address.

## No flaky tests

- No real sleeps. `no-real-test-sleep.test.ts` rejects a new `Bun.sleep`,
  `setTimeout` or `setInterval` unless its allowlist says which real process or
  OS wait needs it.
- Control time with an injected clock or Bun's fake timers. Control order with
  promises the test resolves.
- To test a late event, give it an older generation and assert that nothing
  moved. Do not race two timers.
- Wait for the event that proves readiness. A `running` row in the download
  queue does not mean the process has started, and an open mpv pipe does not
  mean mpv has read its subscriptions.
- Assert an upper time bound only to catch a hang, and make it several times the
  worst CI time. A busy Windows runner can be ten times slower than your machine.
- Do not depend on DNS, an installed tool or the order of an unordered list.
  `fetchGuardedStreamTarget` skips its DNS check only when given a separate
  `fetchImpl`; replacing `globalThis.fetch` is not enough.
- A test of an installer must turn off dependency installs unless it serves them
  from a local fixture. Otherwise it downloads from GitHub.
- `npm-launcher.test.ts` needs real Node. `bun run` can put a `node` on PATH that
  is really Bun, so the test skips there and CI installs Node.
- When a test passes only on a rerun, fix or delete it. Do not raise the retry
  count.

Every process test drains the child's output, reports an early exit, and kills
and reaps what is left before it removes the profile.

## Timeouts

The suite scripts set the per-test limit: 20 s for the CLI and docs, 30 s for
`packages/storage`. `KUNAI_TEST_TIMEOUT_MS` overrides it for the CLI suites; CI
on Linux and the pre-push hook use `60000`. `test-timeout-budget.test.ts` fails
if a limit is dropped. `[test] timeout` in `bunfig.toml` does not work, because
Bun ignores it.

## Integration lanes

`test:integration` runs up to three processes side by side
(`apps/cli/scripts/integration-lanes.ts`). `integration-timings.json` holds the
slow files' worst CI time so they land in different lanes and shards. A new file
needs no entry until it is slow. Files that use the checkout's own `dist/` run
together (`SHARED_DIST_FILES`), because two builds at once delete each other's
output.

Some files run in a CI job of their own. `INTEGRATION_SETS` in the same script
names those groups (`pwsh`, `installer`, `mpv`).
`bun run --cwd apps/cli test:integration:set <name>` runs one, and
`KUNAI_INTEGRATION_SKIP=<names>` leaves it out of the main run. A file added to a
group must still have a job that runs it on each system it covers; see
[repo-infrastructure.md](./repo-infrastructure.md#ci).

## Ink components

Use `apps/cli/test/harness/render-capture.ts`. Do not add `ink-testing-library`:
it fixes the width at 100 columns and cannot simulate a resize.

| Helper                                  | Use it for                                                         |
| --------------------------------------- | ------------------------------------------------------------------ |
| `captureFrame(node, { columns, rows })` | One frame at a given width                                         |
| `captureAllWidths(node)`                | The same node at 72, 100 and 140 columns                           |
| `captureFramesSettled(createFixture)`   | A surface that first reads something; it awaits the fixture's gate |
| `captureResizeSequence(node, steps)`    | Resizes                                                            |
| `simulateTicks(node, { rounds, tick })` | Flicker and interval-driven parts, without real time               |
| `render(node, { columns, rows })`       | Typing keys with `stdin.enqueue`, changing props, reading frames   |
| `captureSurface(name, node)`            | Writing a review capture to `apps/cli/test/__captures__/`          |

- Mount the real component, never a copy of its layout, and measure width with
  `measureColumns`, not string length.
- `countCommits` uses real time. Keep it for checks by hand.
- An "update was not wrapped in act(...)" warning means the test drove the
  component around the harness. Go through the harness; do not filter the text.
- `golden-captures-live.test.tsx` renders each committed capture again and
  compares it, so every capture needs a harness fixture that produces it.

## The agent loop

`test:agent` sends real keys to the real app and reads the frame, the database
and the config back in the same run. Use it for a claim that a feature works for
a user. The commands and rules are in the `verify-kunai` skill
(`.agents/skills/verify-kunai/SKILL.md`).

`KUNAI_REAL_MPV=1` plays a generated file in real mpv and needs both mpv's clock
and Kunai's history row to move. CI runs it on pushes to main.

## Live checks

Live provider, Discord, device and analytics smokes never run in
`bun run test` or a git hook. Work against fixtures, then run one live smoke when
they pass. A provider that was skipped has not passed. Before a release, follow
[release-reliability-gate.md](./release-reliability-gate.md); devices are in
[mobile-device-lab.md](./mobile-device-lab.md).

## Before you hand work over

`bun run ci:affected` is the pre-push gate. `ci:preflight` inside it also checks
the lint baseline, doc paths and doc review dates, which `bun run lint` does not.
Report the revision, the command, what failed and what was skipped.
