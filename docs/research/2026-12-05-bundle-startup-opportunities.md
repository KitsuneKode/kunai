# CLI bundle, compile, and cold-start opportunities

Date: 2026-12-05. Scope: `apps/cli` (Kunai). Read-only survey of the source and build scripts. No bundle was rebuilt for this note, so byte figures below are either source sizes on disk or numbers already recorded in `apps/cli/scripts/build-shared.ts`.

## What already works

These are in place. The opportunities below are the gaps around them.

- `main.ts` `startCli` / `isFastPathInvocation` returns before the container for `--help`, `--version`, and `CLI_SUBCOMMANDS`. Interactive startup is the expensive path.
- `releaseBuildBaseOptions` stubs `react-devtools-core`, forces `process.env.NODE_ENV=production` and `process.env.DEV=false`, and replaces the CLI `package.json` with `{ version }` via `cliVersionManifestPlugin`.
- `npmBundleExternalDependencyPlugin` externalizes `@xmldom/xmldom` from the unpublished `dist/kunai.js` only. Compiled binaries do not use that plugin.
- Linux and macOS compiled targets enable JSC bytecode by default (`bytecodeByDefault`, `BYTECODE_TRIPLE`). The 2026-11-24 note in `build-shared.ts`: shell mounted ~220 ms instead of ~340 ms, `--help` 0.02–0.04 s instead of 0.10 s, about 11 MiB larger, about 28% less memory.
- `RootOverlayLoader` dynamic-imports `root-overlay-shell`. `palette-workflow-port.ts` dynamic-imports shell workflows, setup, the overlay bridge, and the queue bridge. `loadProductionProviderModules` dynamic-imports each provider subpath. Those boundaries do not all defer evaluation; see items 1 and 3.
- `launchShellWithPostPaintStartupWork` is meant to keep startup SQLite off the shell import. The milestone it records is not a paint. See item 5.
- History identity enrich backfill is explicitly after the shell import (`main.ts`, comment at the `history.identity.enrich-backfill` task) because that SQLite work starved the shell import.

## How to read "impact"

A published install is a compiled binary (`bun build` `compile`), not `dist/kunai.js`. `NPM_BUNDLE_BUDGET_KB` (3_408) ratchets the unpublished dev bundle. Per-target binary ceilings in `COMPILED_BINARY_BUDGET_MIB_BY_TARGET` are 103–122 MiB. Almost all of that is the embedded Bun runtime. The app graph is a few MiB (`build-binaries.ts` prints `bundled app graph` from `totalMetafileInputBytes`).

So:

- Dynamic `import()` does **not** shrink `dist/kunai.js` while `npmBundleBuildOptions` sets `splitting: false`. The onboarding-v4 comment in `build-shared.ts` already says lazy loading cannot recover that budget.
- Dynamic `import()` does **not** shrink the compiled binary either. `bun build --compile` still embeds every module the graph can reach, including dynamic imports. It **does** defer module initializers until the import runs, which is cold start and time-to-interactive, not file size.
- `--help` on a compiled binary pays for mapping that image. Bytecode is why `--help` got faster. Cutting unused initializers does not, by itself, make `--help` faster. Cutting the image (or turning bytecode on) does.
- Provider adapter sources under `packages/providers/src` are about 1.19 MB of TypeScript; `direct.ts` files alone are about 502 KB. `videasy/assets/module1_patched.wasm` is 263 KB. Pet strips under `apps/cli/src/app-shell/brand/pets/` are 288 KB. `apps/cli/assets/mpv/kunai-bridge.lua` is 34 KB. None of those move a 110 MiB binary by a full percent. They do show up in parse and init.

## Top 10

Ranked by user-visible impact per effort. Impact is cold start and time-to-interactive unless the row says size or compile time.

### 1. The `@kunai/providers` barrel evaluates every adapter on the interactive path

**Impact:** highest cold-start win. **Effort:** medium.

`packages/providers/src/index.ts` is `export *` of every adapter (`videasy`, `allmanga/direct`, `miruro/direct`, `youtube`, `stremio-addon`, and the rest). Any static import of `@kunai/providers` evaluates that barrel, which evaluates every re-exported module.

The interactive path hits the barrel before the shell:

| Module | Symbol |
| --- | --- |
| `apps/cli/src/ui.ts` | `resolveAnidbCurl` (via `probeCapabilities` / `checkDeps`) |
| `apps/cli/src/services/persistence/ConfigServiceImpl.ts` | `migrateLegacyProviderId` |
| `apps/cli/src/services/download/DownloadService.ts` | `isStremioAddonProviderId` |
| `apps/cli/src/container/bootstrap-providers.ts` | `isStremioAddonProviderId` |
| `apps/cli/src/services/providers/provider-hotfix-manifest.ts` | `verifySignedProviderManifest`, `setActiveProviderHotfixManifest`, others |
| `apps/cli/src/services/playback/deferred-media-materializer.ts` | pulled in because `VlcPlayerService` is a static import (item 4) |

`loadProductionProviderModules` then `Promise.all`s `@kunai/providers/videasy`, `vidlink`, `vidrock`, `rivestream`, `movy`, `vidbolt`, `filesun`, `allmanga`, `hianime`, `animegg`, `kickassanime`, `miruro`, `anilight`, `anidap`, `animeparadise`, and `youtube`. Those dynamic imports are not a deferral boundary today. The barrel has already evaluated the same modules. The second load is a module-map hit.

`bootstrapPersistence` also `import("@kunai/providers/videasy")` only to call `listDeprecatedVidkingEndpoints`. That function lives in `packages/providers/src/videasy/flavors.ts`, which type-imports `direct.ts` and does not value-import it. `packages/providers/src/videasy/index.ts` is `export * from "./direct"`, so the subpath import still evaluates `videasy/direct.ts` (89 KB) and its wasm file import. Wasm instantiation itself is already lazy (`loadWasmExports` dynamic-imports `@assemblyscript/loader`).

**Change:** a small runtime entry (ids, hotfix verify, Stremio id check, AniDB curl, legacy id migrate) that does not `export *` adapter `direct.ts` files. Point the startup files above at that entry or at the specific file. Import `listDeprecatedVidkingEndpoints` from `videasy/flavors.ts`, not `@kunai/providers/videasy`.

**Risks:** one leftover startup import of the barrel restores the whole cost, and nothing fails. `loadProductionProviderModules` contract tests (`apps/cli/test/unit/container/bootstrap-providers.test.ts`, `provider-manifest-identity.test.ts`, `stremio-addon-modules.test.ts`) still pass if the barrel stays eager, so they do not guard this. Hotfix verify must stay available before the first resolve. Do not move adapter code behind an import that `createProviderEngine` calls synchronously while holding a lock the importer needs.

**Measure:**

```sh
bun --cpu-prof run src/main.ts --version   # fast path, should stay flat
# interactive, quit immediately; compare init time of @kunai/providers/src/index.ts
bun --cpu-prof run src/main.ts
```

Add a `performance.now()` span around `createContainer` in a debug log next to the existing `lazyImportMs` log in `main.ts`. After the split, that span should drop by the adapter init time, and `lazyImportMs` (shell import) should stay in the same band.

### 2. `bootstrapProviders` still waits for every lane before `launchSessionApp`

**Impact:** high, once item 1 is real. **Effort:** medium.

`createContainer` (`apps/cli/src/container/index.ts`) awaits `bootstrapProviders` before `bootstrapServices` returns. `loadConfiguredProviderModules` always calls `loadProductionProviderModules`, which awaits all 16 subpaths, then `createProviderEngine({ modules: providerModules })`. `filterEnabledProviderModules` runs inside `createOrderedModulesGetter`, not before the engine is built. Disabled providers are still constructed. Stremio addon modules are already skipped when the opt-in is off (`loadConfiguredProviderModules`).

The shell does not need the YouTube adapter to paint a series home row. The first resolve, a mode switch, and failover do.

**Change:** await only the active lane (from `config.provider` / `config.animeProvider` / `config.youtubeProvider` and `resolveLaunchMode`) before `launchSessionApp`. Admit the other lanes after a real first frame (item 5), and make `ProviderRegistryImpl.get` / `getCompatible` wait for that lane's import instead of answering from a partial list.

**Risks:**

- Deadlock if a provider import waits on the shell and the shell's first resolve waits on the provider import. Keep the import free of Ink and of `SessionController.run`.
- Ordering: a signed hotfix (`activateCachedProviderHotfixManifest`, `reloadProviderRegistryPriority`) can disable or reorder providers the partial registry still exposes. Apply the manifest before the first `getCompatible`.
- Failover and `/provider` can run as soon as the shell is up. A missing module must be a short await, not "provider not registered".
- Tests that call `loadProductionProviderModules` expect the full roster. Keep that function as the full list. Add a separate `loadLaneProviderModules` so those tests stay honest.

**Measure:** new diagnostics milestones beside `recordCliStartupMilestone`: `lane-providers-ready` and `all-providers-ready`, both `elapsedMs: performance.now()`. Compare `session.startup.shell-mounted` (after item 5) on a series launch with YouTube disabled vs all lanes awaited. `apps/cli/test/unit/container/ordered-modules-hotfix.test.ts` is the ordering suite to extend, not replace.

### 3. `launchSessionApp` evaluates playback, post-play, palette bridges, and stats before the first frame

**Impact:** high for time-to-interactive. **Effort:** high.

`main.ts` measures `lazyImportMs` around `import("./app-shell/ink-shell")`. That module's top level is the first-paint graph. `stdinManager.setup()` runs at import. `launchSessionApp` then calls `render(<AppRoot>)` synchronously (no `await` before `render`), so the cost is evaluation plus the first Ink render, not a later fetch.

Static imports on that cone:

- `ink-shell.tsx` imports `playback-provider-fallback` (`pickCompatibleFallbackProvider`), `playback-provider-switch` (`resolveStreamProviderId`), `playback-source-ui`, `source-quality`, `TitleDetailService` (`peekTitleDetail`), `presence-status-line`, `command-router`, `stats-view` (`buildStatsView`), `exit-shell`, `root-content-shell`.
- `root-content-shell.tsx` imports `PlaybackRootContent` from `playback-mount-shell.tsx`.
- `playback-mount-shell.tsx` imports post-play (`PostPlayShell`, `buildPostPlayView`), `kanna-voice`, `offline-episode-index`, `collect-local-titles`, `create-container-media-action-router`, and `runtime-health`.
- `exit-shell.tsx` and `loading-shell.tsx` import `CompanionHost`, which imports `CompanionPet`, which imports `companion-assets.ts` (16 `with { type: "file" }` pet PNGs). File imports bind paths; they do not decode. They still sit on the eval graph and in the binary.
- `command-router.ts` imports `dispatch-palette-command.ts`, which statically imports `resolveHistorySelectionLaunch` and `root-queue-bridge` (`alignSessionLane`). `palette-workflow-port.ts` exists so those stay dynamic, and its comment says queue routing should not be imported directly. The dispatcher imports them anyway.

`RootOverlayLoader` is the pattern that already works: overlay UI is not on this cone.

**Change:** keep `launchSessionApp`, `stdinManager`, and the idle frame in a small module. Dynamic-import `playback-mount-shell` / post-play on the first playback status, and `stats-view` on the stats route. Point palette dispatch at `palette-workflow-port` loaders instead of static bridge imports.

**Risks:**

- A circular import between `ink-shell.tsx` and `playback-mount-shell.tsx` (`openPlaybackShell` is re-exported from `ink-shell.tsx` today). Split the re-export into its own file before making the import dynamic.
- First `o` / quality / subtitle key already had a cold-import stall. `preloadTracksPanelModules` exists for that. Do not preload it from the idle shell.
- `mock.module` tests load the palette port at import time (`palette-workflow-port.ts` comment). A new static import of `shell-workflows` from the shell entry undoes the seam.
- No test asserts the idle shell's module set. `lazyImportMs` is the only current signal, and only with `--debug`.

**Measure:** `--debug` log `Ink shell loaded` / `lazyImportMs` in `main.ts`. After the split, that number should fall, and a playback launch should show the deferred import once. `KUNAI_BUILD_ANALYZE=1 bun run build` and confirm `post-play-shell.tsx` is not an input of the entry chunk only if splitting is turned on for the dev bundle. For the compiled binary, use a CPU profile of `import("./app-shell/ink-shell")` rather than the metafile: the metafile still lists the whole graph.

### 4. mpv sessions still evaluate VLC, Android handoff, and `@xmldom/xmldom`

**Impact:** medium-high startup eval; the main compiled-graph size item the dev budget cannot see. **Effort:** medium.

`bootstrap-services.ts` statically imports all three player classes and then picks one:

```ts
playerMode.kind === "android-handoff"
  ? new HandoffPlayerService(...)
  : playerMode.kind === "managed-vlc"
    ? new VlcPlayerService(...)
    : new PlayerServiceImpl(...)
```

`handoff-player-service.ts` and `vlc/vlc-player-service.ts` both import `stream-gateway.ts`, which imports `dash-gateway-manifest.ts`, which imports `DOMParser` from `@xmldom/xmldom`. `VlcPlayerService` also imports `deferred-media-materializer.ts` (item 1). `PlayerServiceImpl` (mpv) does not import the gateway.

`npmBundleExternalDependencyPlugin` keeps xmldom out of `dist/kunai.js`, so the +98.6 KiB DASH ratchet comment in `build-shared.ts` is gateway code, not the library. `compileBinaryBuildOptions` does not apply that plugin. Every platform binary includes xmldom because every platform binary includes this static edge.

**Change:** dynamic-import `HandoffPlayerService` and `VlcPlayerService` inside the `playerMode.kind` branches. That drops their initializers on the default mpv path. It does not drop them from the binary. A per-target `define` can drop the Android DASH branch only if desktop VLC stops importing `stream-gateway` at the top level too. Desktop VLC uses the gateway today, so OS-based dead-code elimination does not remove xmldom from Linux or macOS builds.

**Risks:** the player must exist before the first playback command and before any code that reads `container.player` during the first frame (`CapabilityIssueStrip` uses the capability snapshot, not the player class). Tests that construct a container with `playerMode.kind === "managed-vlc"` must await the dynamic import. Do not import the player class from `probeCapabilities`; that probe only needs `discoverVlcBinary` / `discoverMpvInvocation`.

**Measure:**

```sh
bun run scripts/build-binaries.ts --only linux-x64 --analyze
# top inputs should list @xmldom/xmldom; record bytesInOutput
```

CPU profile of `bootstrapServices` before and after, default player (mpv). Binary size delta should be ~0. Dev-bundle size delta should be ~0, because xmldom is already external there.

### 5. `shell-mounted` fires when launch is called, and the first frame can still lose to SQLite

**Impact:** medium. Makes items 2 and 3 measurable, and protects the frame the post-paint queue is supposed to protect. **Effort:** low.

`launchShellWithPostPaintStartupWork` (`apps/cli/src/app/bootstrap/post-paint-startup-work.ts`) calls `launchShell()` and then `recordShellMounted()` on the same turn. `main.ts` passes `launchShell: () => { void launchSessionApp(container); }`. `recordCliStartupMilestone(..., "shell-mounted")` therefore stores `performance.now()` at schedule time, not at Ink's first `onRender`.

`schedulePostPaintStartupWork` yields with `Bun.sleep(0)` and then runs `storage-maintenance`, `download-cleanup-scan`, and (when online) `maybeBackgroundRefreshProviderManifest`. One event-loop turn is not a paint. `maybeRunStartupSetup` is awaited on the main flow immediately after that schedule (`main.ts`) and can `import("./app-shell/workflows/setup-workflows")` before Ink flushes.

The unit test `post-paint-startup-work.test.ts` asserts order against a stub `yieldToPaint`. It does not know about Ink.

**Change:** record `shell-mounted` from the first `onRender` passed to `render` in `launchSessionApp` (there is already an `onRender` that calls `sixelOverlayManager.afterInkRender`). Start the post-paint queue from that same callback. Keep `maybeRunStartupSetup`'s heavy import after that callback, or paint the wizard itself as the first frame.

**Risks:**

- Plain mode and a non-TTY smoke must still run the callback. `compiled-smoke` exits before the shell; do not wait forever for a paint that will not happen. Timeout and run maintenance anyway.
- `schedulePostPaintStartupWork` chains tasks in `finally` so a failure cannot skip the rest and shutdown can reject later admission before `disposeContainer`. Keep that chain. Do not fan the tasks out on `maxConcurrent: 2` ahead of the paint.
- Fast quit can dispose SQLite while maintenance is queued. The existing shutdown coordinator already aborts background work. A paint-gated queue must use the same signal. There is a deadlock risk if `onRender` waits for maintenance and maintenance waits for the shell to settle.

**Measure:** log both timestamps. `session.startup.shell-mounted` elapsed should move later, closer to the first paint, and `storage-maintenance` should start after it. Existing test stays valid if `yieldToPaint` remains injectable.

### 6. Bytecode is off for Windows and Android because of the 128 MiB updater ceiling

**Impact:** high on those platforms (startup and `--help`). **Effort:** low after a fresh measurement. **This is a size gate, not a size reduction.**

`bytecodeByDefault` matches `bun-linux-*` and `bun-darwin-*` only. `MAX_RELEASE_BINARY_BYTES` in `apps/cli/src/services/update/platform-assets.ts` is 128 MiB and is baked into shipped updaters. The 2026-11-24 note: bytecode put windows-x64 at 124.6 MiB and android-x64 at 129.1 MiB, so both families stay plain JS. Per-target budgets are tighter than 128 (windows-x64 117, windows-arm64 103, android-arm64 116, android-x64 121) and would fail the build even when the updater ceiling would allow the file.

Those sizes predate the climb of `NPM_BUNDLE_BUDGET_KB` to 3_408. Re-measure before flipping the triple.

**Change:** if a fresh `KUNAI_COMPILE_BYTECODE=1` build is under 128 MiB, add that triple to `BYTECODE_TRIPLE` and raise only that entry in `COMPILED_BINARY_BUDGET_MIB_BY_TARGET`, with the new measurement written next to the old one. Leave android-x64 plain if it is still over 128. Do not raise `MAX_RELEASE_BINARY_BYTES`. Old binaries refuse anything larger, so a bigger ceiling does not help anyone who already installed.

**Risks:** windows-x64 at 124.6 had about 3 MiB of slack. Later JS growth can cross 128 without a budget test if the per-target cap is set too close to the wall. `assertCompiledBinaryBudget` is the early warning; the archive step is the hard wall. Bytecode also changes startup enough that `compiled-binary-smoke` and `--help` timing should be re-checked, not only the file size.

**Measure:**

```sh
KUNAI_COMPILE_BYTECODE=1 bun run scripts/build-binaries.ts --only windows-x64 --only windows-arm64 --only android-arm64 --only android-x64
KUNAI_COMPILE_BYTECODE=0 bun run scripts/build-binaries.ts --only windows-x64 --output-directory /tmp/kunai-plain
# stat both, then time `$binary --help` and a headless startup smoke
```

`KUNAI_COMPILE_BYTECODE=0|1` is already the A/B switch in `bytecodeFor`.

### 7. `probeCapabilities` can spawn curl, and the graphics probe is still on the way to the shell

**Impact:** medium, and occasionally multi-second. **Effort:** low-medium.

`checkDeps` → `probeCapabilities` in `apps/cli/src/ui.ts` runs after `await graphicsProbeReady`. `initTerminalGraphicsProbe` (`apps/cli/src/image/probe.ts`) is started earlier so it overlaps the dynamic imports, but it is awaited before `checkDeps`, and `checkDeps` may write remediation to stdout. The probe comment in `main.ts` says the TTY query is ~100 ms, ~400 ms on Windows conhost. If the imports finish first, that wait is fully serial.

On the mpv path, hardware decode does not spawn mpv: `probeMpvHwaccel` defaults off and startup calls `readCachedMpvHardwareAcceleration`. Curl does not get that treatment. `canExecuteCurlInvocation` uses `Bun.spawnSync` of `curl --version` with a 5_000 ms timeout, every interactive start, via `resolveAnidbCurl`. `which()` for mpv, vlc, ffprobe, and yt-dlp is synchronous and serial in front of that.

**Change:** cache the curl verdict the same way as the hwaccel probe (path, mtime, impersonate flag). Run the `which` probes and the graphics probe concurrently. Keep stdout silent until both finish so the escape query cannot interleave with remediation text.

**Risks:** a cache that ignores a newly installed curl will leave anime search empty until something invalidates it. Key the cache on the resolved path and mtime. `kunai doctor` (`runDoctor`) should keep a live probe. A hung curl today blocks startup for up to 5 s; a cache must store the failure too, with a short TTL, or the next launch repeats the hang. Do not hold a subprocess lock across `createContainer`.

**Measure:** `performance.now()` around `checkDeps` and around `initTerminalGraphicsProbe`, logged next to `lazyImportMs` under `--debug`. Worst case is the 5 s timeout. Typical case is one process spawn plus the Windows probe.

### 8. The budget that developers ratchet is not the startup graph and not the binary

**Impact:** medium as a guardrail. Low as a direct size win. **Effort:** low.

`assertNpmBundleBudget` checks `dist/kunai.js`. `npmBundleBuildOptions` sets `splitting: false`, `packages: "bundle"`, `minify` on unless `--no-minify`. The file's own history says the cap was raised whenever a feature landed because lazy imports cannot move bytes out of that single file. Last recorded measurement in the comment (Kanna merged onto shell v4) was 3,488,889 bytes against 3_408 KiB, about 900 bytes of headroom. That number is not what npm installs (`NPM_PACK_PACKED_BUDGET_BYTES` is 32 KiB for the Node launcher) and not what `compileBinaryBuildOptions` embeds.

There is no assertion on:

- bytes of modules evaluated before `launchSessionApp` (static imports from `main.ts` → `container` → barrel → `ink-shell`)
- `@xmldom/xmldom` inside a compiled metafile
- embedded file assets (wasm, pet PNGs, Lua bridge)

Turning `splitting: true` on the dev bundle would make an entry-chunk budget meaningful for `bun run start`. It would not change compiled binaries. Do not treat a splitting flag as a binary-size project.

**Change:** when `metafile: true` (already always on), sum `bytesInOutput` for inputs that are static imports of the entry versus dynamic imports, and fail the build if the static set grows by more than a small ratchet. Print the xmldom line from `build-binaries.ts --analyze` in CI for one host triple. Leave `NPM_BUNDLE_BUDGET_KB` as the dev-bundle backstop.

**Risks:** Bun's metafile import kinds must be checked against one real metafile before the assertion is trusted. A wrong classification either blocks every PR or never fires. Dynamic imports that item 1 shows are actually eager must be counted as static until the barrel is split, or the new budget will bless the current startup graph.

**Measure:**

```sh
KUNAI_BUILD_ANALYZE=1 bun run build
bun run scripts/build-binaries.ts --only linux-x64 --analyze
# compare topReleaseInputs and the static-import subset
```

`apps/cli/test/unit/scripts/build-shared.test.ts` pins `NPM_BUNDLE_BUDGET_KB === 3_408`. Update that test in the same change as any new ratchet.

### 9. Tracks-panel preload imports the workflows barrel, not the picker module

**Impact:** medium for playback time-to-interactive (the `o` key), not for idle cold start. **Effort:** low.

`preloadTracksPanelModules` in `playback-mount-shell.tsx` does `void import("./workflows")` and `void import("@/app/playback/tracks-panel-pick")`. `apps/cli/src/app-shell/workflows/index.ts` re-exports `picker-workflows`, `setup-workflows`, `shell-workflows`, and `history-workflows`. The comment says both entry points lazy-import the tracks panel so the first keypress is not a cold import. The barrel warms setup and shell workflows on that path too.

`openTracksPanel` is exported from `picker-workflows.ts`. The preload can import that file.

**Risks:** `shell-workflows.ts` is the module `handleShellAction` lives in. If the first palette action races the narrower preload, that action pays the import the tracks panel used to pay. That is the right trade. Do not preload `workflows/index.ts` from `launchSessionApp`. Setup is already loaded on demand via `loadSetupWorkflow` in `maybeRunStartupSetup`. A test that mocks `import("./workflows")` as a single module will miss the narrower path.

**Measure:** CPU profile from playback-ready to the first `o` press, before and after. Idle `lazyImportMs` should not move.

### 10. A full binary build recompiles `src/main.ts` once per target, two at a time

**Impact:** CI and local compile time. No user startup change. **Effort:** low for jobs, medium for a stamp.

`build-binaries.ts` runs `Bun.build(compileBinaryBuildOptions(...))` per `RELEASE_BINARY_TARGETS` entry through `mapWithConcurrency`. `resolveBuildConcurrency` defaults to 2 (`--jobs` or `KUNAI_BUILD_JOBS`). Each call starts at `src/main.ts` with `minify: true`, `metafile: true`, the release plugins, and usually bytecode. A non-`--only` build deletes `dist/bin` first.

`dist/kunai.js` cannot be the compile input. `npmBundleBuildOptions` externalizes `@xmldom/xmldom` and is a different graph. Compiling from source for each triple is required. Parsing and minifying that graph ten times is the cost.

`metafile: true` has to stay. `assertNoForbiddenReleaseInputs` is what keeps tests and `.archive` out of the binary. Writing the pretty JSON is already gated on `--analyze`.

**Change:** default jobs to the host CPU count in CI (keep 2 as the local default if memory is the limit; bytecode compiles are large). Skip a target when a stamp matches: Bun version, `bytecodeFor` result, `releaseDefine()` keys, and a hash of the CLI sources and workspace packages. `--only` already preserves siblings; the stamp is for the all-target rebuild.

**Risks:** a stamp that ignores `KUNAI_TMDB_BUILD_KEY`, `KUNAI_SMOKE_RELEASE_KEY_SPKI`, or the Bun version will ship a stale binary that still passes the size budget. Two jobs must not share a half-written stamp. `apps/cli/test/integration/build-binaries-incremental.test.ts` uses a fake compiler; extend it rather than assuming `--only` covers this. Do not drop `assertNoForbiddenReleaseInputs` on a cache hit unless the stamp covers the graph guard's inputs.

**Measure:** wall time of `bun run scripts/build-binaries.ts --only linux-x64` versus `--jobs` equal to cores, printed today as `[binaries] wrote N binaries ... (Xms)`. Record peak RSS. A stamp's value is the second run, which should skip compile and still run the budget stat.

## Suggested measurement set

Run from `apps/cli` on a release-like build (`minify` on, no `--no-budget`).

| Question | Command | Metric |
| --- | --- | --- |
| Dev bundle size and top inputs | `KUNAI_BUILD_ANALYZE=1 bun run build` | `[build] dist/kunai.js` bytes vs 3_408 KiB; `[build] input …` lines; `dist/build-meta.json` |
| One compiled binary | `bun run scripts/build-binaries.ts --only linux-x64 --analyze` | file size vs `compiledBinaryBudgetMib("linux-x64")` (122 MiB); top graph inputs; xmldom line |
| Bytecode A/B | `KUNAI_COMPILE_BYTECODE=0` and `=1` on `windows-x64` and `android-x64` | file size vs 128 MiB; `time $bin --help` |
| Fast path | `bun --cpu-prof run src/main.ts --help` | must not show `createContainer` or `ink-shell` init |
| Interactive cold start | `bun run src/main.ts --debug` and quit | `lazyImportMs`; add spans for `checkDeps`, `createContainer`, first `onRender` |
| Compiled interactive | existing `test:binary:smoke` plus a one-shot TTY launch | `session.startup.shell-module-loaded` and a real paint milestone |
| Compile wall time | `bun run scripts/build-binaries.ts --jobs N --only linux-x64` | trailing `(Xms)` log |

`recordCliStartupMilestone` writes `elapsedMs` from process start into diagnostics (`session.startup.shell-module-loaded`, `shell-mounted`, `browse-mounted`, `idle-context-ready`). Until item 5, do not treat `shell-mounted` as time-to-interactive.

There is no startup benchmark in the repo. The numbers worth keeping are a profile and those milestones, not a new synthetic score.

## Not worth doing first

- Shrinking pet PNGs, the Lua bridge, or the videasy wasm to chase binary size. Together they are under 1 MiB. The updater wall is 128 MiB of Bun-plus-bytecode.
- Enabling `splitting: true` as a binary-size project. It only affects the unpublished dev bundle.
- Deleting provider adapters to save startup time before the barrel is split. The bytes would leave the binary, but item 1 recovers the startup cost without dropping failover providers.
