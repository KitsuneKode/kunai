# Kunai

Terminal-first Bun CLI that finds direct video streams (anime, series, movies, YouTube) and plays them in `mpv`. TypeScript, Ink, SQLite, Turborepo. `CLAUDE.md` is a symlink to this file.

## Project map

- `apps/cli` - the CLI: `domain/` rules, `services/` and `infra/` I/O, `app/` flows, `app-shell/` Ink UI
- `apps/android` - the Android app: a screen around the same program
- `apps/docs` - public site, with its content in `docs/`
- `packages/providers` - stream sources; `packages/storage` - user paths and SQLite
- `.docs/` - current internal docs; `.plans/` - unfinished work; `.archive/` - history, never cite it

To find the files behind a feature, search [.docs/feature-map.md](.docs/feature-map.md) for its name. It is long, so don't read it whole.

## Never

- Touch the real user profile. Run the app by hand with `KUNAI_CONFIG_DIR` set, or `storageRootEnv` in a harness.
- Run raw `bun test`. `bun run test` isolates the profile.
- Turn analytics on without an explicit keystroke from the user. A skip or default must not create an `installId`.
- Report a stream you did not probe with `verifyCandidateStream`.
- Delete a branch, worktree or stash without running `bun run wip:audit` first. If any work exists only locally, ask its owner before deleting it.
- Make extra backup copies of the repo or its files. The maintainer’s workstation backs up unfinished work nightly.

<important if="you need to run, build, test, lint or format">

```sh
bun run dev              # run the app (-S "Dune", -i 438631 -t movie, -a for anime, --debug)
bun run dev:relay        # local relay server
bun run typecheck        # also: lint, fmt
bun run test             # workspace suites, or test:cli:file <paths> for specific CLI tests
bun run test:agent       # real CLI sessions, including onboarding and --setup with tmux
bun run build            # finds errors the typecheck misses
bun run verify:doc-paths # after editing this file or .docs/
bun run wip:audit        # work that exists only here
```

Before calling a release green, run `bunx turbo run typecheck lint test --force` and `bun run test:agent`. Check the output for skipped tests.
</important>

<important if="you are adding a flag, setting or capability">

Wire it to code that reads it, and make it possible to turn off again. Cover every entry point it applies to, both anime and TMDB titles, and Linux, macOS and Windows.
</important>

<important if="you are adding or changing a provider">

- The live providers are exactly the entries of `PROVIDER_ROSTER` in `packages/providers/src/roster.ts`.
- Episodes count from 1 in the UI. `isAnimeProvider: true` selects anime mode.
- The relay carries metadata only, and its URL stays empty by default: a published binary can't be changed.
- AllManga keys rotate about monthly. Run `bun run test:live:allmanga-crypto` and follow [.docs/provider-dossiers/allmanga.md](.docs/provider-dossiers/allmanga.md).
</important>

<important if="you are reading or writing user files, or assets inside the compiled binary">

- Get user paths from `getKunaiPaths()` in `packages/storage/src/paths.ts`.
- Embedded assets live under `/$bunfs/`. `Bun.write` can copy them; Node's `fs.copyFile` can't.
</important>

Read first, only when it applies:

- Adding or deleting a test: [.docs/testing-strategy.md](.docs/testing-strategy.md)
- Checking a change in the real app: the `verify-kunai` skill
- Moving code between layers: [.docs/runtime-boundary-map.md](.docs/runtime-boundary-map.md)
- Analytics or the consent question: [.docs/analytics-privacy-contract.md](.docs/analytics-privacy-contract.md)
- Filing or acting on an audit finding: [.docs/agents/audit-findings-bar.md](.docs/agents/audit-findings-bar.md)
