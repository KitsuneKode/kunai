# Kunai

Kunai is a terminal-first Bun CLI that finds playable direct-provider video
streams and hands them off to `mpv`. `CLAUDE.md` is a symlink to this file —
edit this one.

## The four ways to hurt yourself

1. **Writing to the real profile.** Test preloads redirect storage and
   credentials to a temporary profile. Use `storageRootEnv` for standalone
   harnesses or `KUNAI_CONFIG_DIR` for a dedicated manual profile; never point
   tests or debug runs at live SQLite files. The CLI preload also checks the
   original profile for lasting changes; fix any reported bypass.
2. **Believing a green gate.** A passing root `bun run typecheck` / `test` can be
   a turbo cache replay — re-run with `--force` or per-package before claiming
   green. Pwsh-gated installer tests land in the "N skip" line, not the failure
   count. `verify:doc-coverage` runs locally and in CI, but its CI job only
   fires on pushes or diffs that touch code areas it covers — a green PR does
   not prove it ran.
3. **Enabling analytics by accident.** Only an explicit keystroke may turn it on.
   A skip, an accept-all-defaults, or any non-interactive path that creates an
   `installId` or permits a send is a contract breach, not a bug.
4. **Shipping a shared relay URL.** `providerRelay.baseUrl` is empty by default
   and user-owned. Published binaries are immutable, so a baked-in host is
   forever.

## Non-negotiables

Each of these is enforced by a test or is expensive to get wrong.

- **Layering is a test, not a convention.**
  `apps/cli/test/unit/architecture/boundary-imports.test.ts` is authoritative;
  placement judgment lives in [.docs/runtime-boundary-map.md](.docs/runtime-boundary-map.md).
- **Entrypoints are app-scoped.** `apps/cli/src/main.ts` is the only desktop CLI
  entrypoint. `apps/mobile/src/entry.ts` is the only mobile entrypoint; neither
  app may import the other.
- **Production providers are the ones
  `loadProductionProviderModules()` returns** in
  `apps/cli/src/container/bootstrap-providers.ts`. A module existing under
  `packages/providers/src/` does not make it live.
- **Episode numbers are 1-based in the UI.** Providers adapt internally.
- **`isAnimeProvider: true` is what puts a provider in anime mode.**
- **AllManga crypto has no reference implementation left.** ani-cli `a6ac602`
  (v5) moved to anidb and deleted every AllAnime path, so
  `packages/providers/src/allmanga/api-client.ts` and `crypto.ts` are checked
  against the **live mkissa chunk**, not against ani-cli. Upstream rotates every
  constant at once, roughly monthly; `bun run test:live:allmanga-crypto` says
  whether the pinned set still works and which half is stale, and
  [.docs/provider-dossiers/allmanga.md](.docs/provider-dossiers/allmanga.md)
  carries the recovery procedure.
- **A provider must never report success for a stream it has not probed.**
  `verifyCandidateStream` is the only resolve gate; it takes the candidate so
  the probed request and the shipped request cannot diverge. Coverage is
  enforced by `packages/providers/test/provider-resolve-gate-coverage.test.ts`,
  and an exemption needs a runtime reason recorded there.
- **Relay is metadata-only** — no media route, no video fallback; stream URLs
  stay direct. `packages/relay` is the single implementation and
  `apps/relay-server` stays a thin adapter.
- **Analytics is user-controlled.** The full contract is
  [.docs/analytics-privacy-contract.md](.docs/analytics-privacy-contract.md) and
  it is gated by `analytics-disclosure-once`, `analytics-endpoint-pin`, and
  `analytics-payload-drift` in `apps/cli/test/unit/architecture/`. Read it before
  touching `services/analytics`, `domain/analytics`, or `apps/analytics-ingest`.

## Hit every seam

**The house failure mode is the silent no-op** — a flag parsed and dropped, a
setting persisted and ignored, a capability declared and never read.
`apps/cli/test/unit/architecture/contract-conformance.test.ts` catches some of
it; the rest is this list. On a change that adds or alters behaviour, walk it
before calling the work done and say which entries applied.

- **Declaration → reader.** If you add a flag, config key, capability, or
  contract field, name the code that consumes it. If nothing does, you shipped
  a no-op.
- **Reverse states.** If you added a way in, add the way out and the way to see
  it. Enable needs disable, queue needs dequeue, a one-way door is a bug.
- **Entry points.** A behavior reachable from browse is usually also reachable
  from the command palette, a hotkey, and post-play. Fixing one is not fixing
  the feature.
- **Both lanes.** Anime and TMDB identity resolve differently. A catalog or
  history change needs a decision for each.
- **Every provider.** Provider-shaped changes need a decision per adapter, even
  if the decision is "not supported here".
- **Every platform.** Linux, macOS, and Windows. Most cross-platform CI failures
  here are tests pinning one OS's incidental behavior, not real breakage.
- **Docs.** Update the doc that owns the subject in the same change set.

## Commands

```sh
bun run dev                       # interactive shell
bun run dev -- -S "Dune"          # search on launch
bun run dev -- -i 438631 -t movie # jump to a TMDB id
bun run dev -- -a                 # anime mode
bun run dev -- --debug            # verbose redacted logging to ./logs.txt
bun run dev:relay                 # local relay server
bun run link:global               # install `kunai` from this checkout
```

Before finishing: `bun run typecheck`, `bun run lint`, `bun run fmt`, and
`bun run verify:doc-paths` if you touched `AGENTS.md` or `.docs/`. Use
`bun run test`, never `bun test` directly. Run `bun run build` after a complete
feature — it catches build-only errors. Tests live in `apps/cli/test/{unit,integration,live}/`;
relay smoke is opt-in (see [.docs/testing-strategy.md](.docs/testing-strategy.md)).

A test that needs a timeout or a real sleep to pass is wrong. Anchor injected
clocks past the data they read, never to a hardcoded date.

## User data

Paths are platform-resolved by `getKunaiPaths()` in
`packages/storage/src/paths.ts` — Linux `~/.config/kunai`, macOS
`~/Library/Application Support/kunai`, Windows `%APPDATA%\kunai`. Never hardcode
`~/.config`. `KUNAI_CONFIG_DIR` selects a dedicated profile root instead
(config/data/cache siblings under it); see
[install-and-update.mdx](docs/users/install-and-update.mdx). Config is `configDir/config.json`; the mpv bridge script is
`configDir/mpv/kunai-bridge.lua`; `kunai-data.sqlite` lives in the OS data dir
and `kunai-cache.sqlite` in the OS cache dir; `./logs.txt` exists only under
`--debug`. SQLite owns history and cache — the JSON history and cache stores are
legacy implementation details.
