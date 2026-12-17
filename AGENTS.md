# Kunai

Terminal-first Bun CLI that resolves direct video streams (anime, movies, TV series, YouTube) and hands them off to `mpv`. `CLAUDE.md` is a symlink to this file — edit this one.

Code is the source of truth. Route through [.docs/feature-map.md](.docs/feature-map.md) before grepping, and read only the 1–2 deep docs relevant to your change (full index: [.docs/README.md](.docs/README.md)).

## Commands

```sh
bun run dev                       # interactive shell (-S "Dune", -i 438631 -t movie, -a, --debug)
bun run dev:relay                 # local metadata-only relay server
bun run typecheck                 # TS 7 typecheck across all workspaces (turbo-cached)
bun run lint                      # oxlint across workspaces + root scripts
bun run fmt                       # oxfmt across workspaces + root
bun run test                      # never run raw `bun test` — preload isolates user profile
bun run build                     # npm bundle + host binary (catches build-only errors)
bun run verify:doc-paths          # run when editing AGENTS.md or .docs/
bun run wip:audit                 # run before deleting branches, worktrees, or stashes (then wip:backup)
```

Use `--force` (`bunx turbo run typecheck lint test --force`) or per-package runs before claiming a release-grade green gate. Tests must never rely on real sleeps or hardcoded dates.

## Four Hard Hazards

1. **Never touch the real user profile.** Tests run under preload isolation; standalone harnesses must use `storageRootEnv` or `KUNAI_CONFIG_DIR`.
2. **Never enable analytics without an explicit user keystroke.** Skips, defaults, or non-interactive paths must never create `installId` or send events ([.docs/analytics-privacy-contract.md](.docs/analytics-privacy-contract.md)).
3. **Never ship a shared relay URL.** `providerRelay.baseUrl` stays empty by default — published binaries are immutable.
4. **Never report a stream you did not probe.** Every direct provider stream must pass `verifyCandidateStream` (`packages/providers/test/provider-resolve-gate-coverage.test.ts`).

## Architecture Invariants

- **Layering** (enforced by `apps/cli/test/unit/architecture/boundary-imports.test.ts`): `domain/` never imports `app`/`app-shell`/`services`; `infra/` and `services/` never import `app`/`app-shell`; `app-shell/` never imports provider/player runtime; only the shell imports `ink`; `apps/cli/src/main.ts` and `apps/mobile/src/entry.ts` never cross-import. Map: [.docs/runtime-boundary-map.md](.docs/runtime-boundary-map.md).
- **Providers:** Live production providers are strictly what `loadProductionProviderModules()` returns in `apps/cli/src/container/bootstrap-providers.ts`. Episodes are 1-based in UI; `isAnimeProvider: true` selects anime mode; relay (`packages/relay`, `apps/relay-server`) is metadata-only.
- **No silent no-ops:** Every added flag, setting, or capability must have a real consumer, reverse state (enable/disable), and coverage across applicable entry points, anime+TMDB lanes, and Linux/macOS/Windows.
- **User paths:** Always resolve via `getKunaiPaths()` in `packages/storage/src/paths.ts` — never hardcode `~/.config`. SQLite (`kunai-data.sqlite`, `kunai-cache.sqlite`) owns history and cache.

<important if="editing Bun file/process paths or compiled binary assets">
Prefer Bun APIs (`Bun.spawn`, `Bun.which`, `Bun.file`/`Bun.write`, `writeAtomicJson` in `apps/cli/src/infra/fs/atomic-write.ts`). Keep Node `fs` for atomic replace, append, and mpv socket probes. Embedded binary assets resolve to `/$bunfs/...` (`Bun.write` handles them; Node `fs.copyFile` does not). Keep `setTimeout` (not `Bun.sleep`) for cancellable mpv IPC deadlines.
</important>

<important if="touching AllManga crypto or provider playback">
`packages/providers/src/allmanga/api-client.ts` and `crypto.ts` track the live upstream mkissa chunk (monthly rotations). Run `bun run test:live:allmanga-crypto` and follow [.docs/provider-dossiers/allmanga.md](.docs/provider-dossiers/allmanga.md).
</important>

<important if="editing analytics, docs, or filing audit issues">
- Analytics changes: read [.docs/analytics-privacy-contract.md](.docs/analytics-privacy-contract.md) (gated by `analytics-*` architecture tests).
- Docs authority: `.docs/` (current), `.plans/` (unfinished intent, indexed by `.plans/roadmap.md`), `.reference/` (live reference, never imported), `.archive/` (no authority — never cite), `docs/` (public site in `apps/docs`).
- Issues & audits: read [.docs/agents/audit-findings-bar.md](.docs/agents/audit-findings-bar.md) before filing or acting on audit findings.
</important>
