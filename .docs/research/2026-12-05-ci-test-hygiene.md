---
status: current
lastReviewed: "2026-12-05T08:45:00Z"
---

# CI test hygiene follow-up (2026-12-05)

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Companion to the flakiness research note in [PR #914](https://github.com/KitsuneKode/kunai/pull/914) (`docs/research/2026-12-05-ci-flakiness-and-slowness.md` on that branch). This branch implements `fix/ci-test-timeout-and-timings`.

## What we changed in code

- `apps/cli/scripts/test-suite-run.ts` + `test-suite-timeout.ts`: Turbo suite tasks read `KUNAI_TEST_TIMEOUT_MS` (default 20s local, 60s Linux CI and pre-push).
- Linux Test job sets `KUNAI_TEST_TIMEOUT_MS=60000`; `main` pushes upload Bun `--timings` output as the `verification-test` artifact (file is gitignored, created in CI only).
- `packages/core/test/provider-cycle-racing.test.ts`: race fixtures use abort-driven hangs instead of multi-second real sleeps.

## What not to remove (matters)

| Area                                                                           | Why keep it                                                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `activation-lock.test.ts`, `install-scripts*.test.ts`, download deadline tests | Caught real product bugs; quarantine or delete hides regressions                            |
| `sleep-allow` Ink / debounce unit tests                                        | Documents missing clock seams; deleting tests does not fix flakiness; inject clocks instead |
| `npm-global-install` hermetic block                                            | Skips unless explicitly enabled; preserved for manual/npm policy audits, not PR noise       |
| Provider matrix, AllManga canary, future-clock sweep                           | Scheduled signals, not PR flakes; do not fold into `test` or add `--retry`                  |
| mpv-native integration tests                                                   | Gated on `Bun.which("mpv")`; Linux Test uses stub yt-dlp only by design                     |

## Low-value / misprioritized work (do not do first)

- **Deleting "slow" tests** because they appear in a timings file: shard balance is the fix, not fewer assertions.
- **Global `bun test --retry`**: masks starvation and live-provider rot.
- **Raising timeout beyond 60s without lowering parallel contention**: moves which file loses, does not shorten CI.
- **Removing `test:integration` → `build` edge**: brings back torn `dist/` flakes (`release-build`, `npm-pack-guard`).

## Next structural targets (unchanged from #914)

1. Ink debounce hooks: inject clocks so `wait-until` + `sleep-allow` list shrinks.
2. Linux CLI sharding: after timings artifact proves file weights (`activation-lock`, mpv harness, `install-scripts`).
3. Dedupe typecheck across Test + OS binary jobs without reintroducing unsafe Turbo cache on `typecheck`.
4. Optional hosted `turbo run test --concurrency=N`: measure on `ubuntu-latest` before committing.

## Rerun policy (documented, not automated)

On Linux Test: one **manual** re-run is reasonable only when the log shows Bun per-test timeout in a file already on the sleep-allow / `waitUntil` list. Assertion failures and second failure on the same SHA are regressions. No GitHub auto-retry, no `bun test --retry` in CI.
