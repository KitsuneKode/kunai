# Kunai

Kunai is a terminal-first Bun CLI that finds playable direct-provider video
streams and hands them off to `mpv`. `CLAUDE.md` is a symlink to this file —
edit this one.

## The four ways to hurt yourself

1. **Writing to the real profile.**
2. **Believing a green gate.**
3. **Enabling analytics by accident.**
4. **Shipping a shared relay URL.**

## Non-negotiables

- **Layering is a test, not a convention.**
- **Entrypoints are app-scoped.**
- **Production providers are the ones `loadProductionProviderModules()` returns**
- **Episode numbers are 1-based in the UI.**
- **`isAnimeProvider: true` is what puts a provider in anime mode.**
- **AllManga crypto has no reference implementation left.**
- **A provider must never report success for a stream it has not probed.**
- **Relay is metadata-only**
- **Analytics is user-controlled.**

## Hit every seam

- **Declaration → reader.**
- **Reverse states.**
- **Entry points.**
- **Both lanes.**
- **Every provider.**
- **Every platform.**
- **Docs.**

## Commands

Before finishing: `bun run typecheck`, `bun run lint`, `bun run fmt`, and
`bun run verify:doc-paths` if you touched `AGENTS.md` or `.docs/`. Use
`bun run test`, never `bun test` directly. Run `bun run build` after a complete
feature — it catches build-only errors. Tests live in `apps/cli/test/{unit,integration,live}/`;
relay smoke is opt-in (see [.docs/testing-strategy.md](.docs/testing-strategy.md)).

A test that needs a timeout or a real sleep to pass is wrong. Anchor injected
clocks past the data they read, never to a hardcoded date.
