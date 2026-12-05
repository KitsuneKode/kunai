---
status: draft
lastReviewed: "2026-12-05"
---

# CLI perceived-speed: what to show while work is still running

> Agent-facing. Not a user doc. Sibling performance notes live under `.docs/research/`. This note is only about what the terminal shows, and when.

Read against the tree on 2026-12-05. Claims cite the file that owns them. No new timings were measured. Numbers below are the constants and comments already in source.

## The rule

Ink can paint whenever the event loop is free. A phase `await` does not freeze the frame. What freezes the experience is an await that runs **before** the shell has been given something useful to draw.

The session has three layers. Work belongs in one of them:

| Layer | Owns | Must not own |
| --- | --- | --- |
| Shell (`apps/cli/src/app-shell/`) | First paint, keyboard, progressive fill-in | Fetching the data it needs before it mounts |
| Phase (`SearchPhase`, `PlaybackPhase`) | The session loop: mount a surface, dispatch what is already known, return when the user is done | Serial network that the mounted surface could run underneath itself |
| Service (search, enrichment, catalog, resolve gate) | The work, cancellation, cache, progress callbacks | Deciding that the terminal stays on the previous frame until the work finishes |

`SessionStateManager.dispatch` is synchronous and is the only bus the shell subscribes to (`SessionStateManager.ts` notifies listeners before `dispatch` returns). If a phase does not dispatch, the shell cannot move. Diagnostics are a log. The loading rail samples them only when session state already changed, so a timeline mark by itself does not paint.

`Phase.execute` is one promise (`Phase.ts`). `SessionController.run` awaits search, then awaits playback (`SessionController.ts` around the phase loop). That sequence is fine. The deadlock is inside each phase: the next useful mount sits behind the await.

## What already hill-climbs

Copy these. Do not replace them with a spinner.

- **Calendar is mounted, not awaited.** `beginCalendarRoute` clears the query, sets `searchState: "loading"`, and returns to the loop. Browse opens with `initialCalendarRoute`. The schedule loads in `onLoadCalendar`, and only `onCalendarAccepted` writes results (`SearchPhase.ts` comments at the calendar request, and the `onLoadCalendar` / `onCalendarAccepted` callbacks). Close-time visit bookkeeping refuses to infer a visit from leftover rows.
- **Startup recommendation picks are the same shape.** `pendingInitialRoute === "recommendation"` sets `startupPicks` and continues. Browse mounts with a live field. `browse-first-run-ui.tsx` states the contract: picks used to be awaited before mount, so a cold cache showed a welcome screen that took no typing. Cold start copy tells the user to type without waiting. Focus stays on the field when picks arrive on their own (`picksFocusZone`).
- **Recommendations inside browse are stale-while-revalidate.** `onLoadRecommendations` returns the current rows (or an explicit "loading in the background" empty) plus a `revalidate` promise (`SearchPhase.ts` `onLoadRecommendations`).
- **Empty home defers idle context.** `shouldDeferBrowseIdleContext` is true for a pending calendar, and for an empty query with no results and no route (`search-startup-policy.ts`). The shell calls `loadIdleContext` after mount. History metadata healing is already fire-and-forget (`SearchPhase.readLocalBrowseHistory`).
- **Dwell prefetch pays the Enter path in advance.** After ~500ms on a row, `onPrefetchOption` warms provider mapping, identity, title detail, and the anime episode catalog. Top anime results are warmed when a search completes. Both are deduped per session.
- **Preview work stays off the key path.** `useSettledValue` (150ms) gates poster and detail work so a run of arrows does not spawn fetches mid-navigation. `PosterInitialBlock` paints a letter while the image is absent. HDR capability advice is fire-and-forget and "never a startup gate" (`playback-stream-ready.ts`).
- **A loader exists for the two gaps someone already noticed.** `RootIdleShell` shows `SakuraLoader` when `searchState === "loading"` (bootstrap `-S` before browse exists) and when `view === "details"` (title selected, episode not yet). Stall recovery at 20s gives a way out when loading cannot be cancelled (`loading-shell-runtime.ts` `shouldShowStallRecoveryPrompt`).
- **The event-loop deadlock class is already patched.** A phase that returns `cancelled` without ever yielding retries on microtasks and starves SIGINT. `SessionController` inserts `Bun.sleep(0)` per iteration. Offline empty-query search parks on a real state subscription instead of spinning. Keep that discipline. A new "fast path" that resolves without blocking on input reintroduces it.

## Anti-patterns

### 1. Await the route, then mount browse

`loadSearchRoute` is the opposite of the calendar. It sets `searchState: "loading"`, awaits trending, surprise, random, or discover, dispatches the finished list, and returns. The caller then continues the loop and only then opens browse (`SearchPhase.ts` `loadSearchRoute`, and the startup branch that awaits it for every non-calendar, non-recommendation route).

In-session `/trending`, `/surprise`, and `/random` are worse. Those handlers run **after** `openBrowseShell` has settled, which clears the root slot (`root-content-state.ts` `settle` sets the session to null). The user leaves a live list, sits on `RootIdleShell`'s "Searching…", then browse remounts with the rows already complete. Calendar and startup picks never take that trip.

`RootIdleShell`'s search loader is honest and still the wrong surface: no field, no previous rows, no `/calendar`. The loader the user can type under is `BrowseLoadingBlock`, and it only exists once browse is mounted.

### 2. Hold the list until badges exist

`loadBrowseDisplayContext` awaits `resultEnrichmentService.enrichResults` before it returns (`search-phase-browse-context.ts`). Enrichment is local (history, offline artifact peek, badge cache, 30s TTL in `ResultEnrichmentService`) but it is still on the critical path:

- Bootstrap and `-S`: when the search returned rows, SearchPhase awaits display context, and unless idle context was deferred it also awaits `buildBrowseIdleContext`, **then** calls `openBrowseShell`. Deferral is only the empty home (`shouldDeferBrowseIdleContext`). A text search never gets it.
- Interactive Enter: `onSearch` dispatches `loading` immediately (good), then awaits search **and** display context before resolving the options. Browse treats `searchState === "loading"` as a full-body replacement (`browse-shell.tsx`: the loading branch is checked before `displayOptions`). The previous list is unmounted for the whole chain, including the badge pass after hits already exist. `onLoadDiscovery` does the same.

Badges are progressive disclosure. They are not the list.

### 3. Unmount browse, then await, then tell the shell a title was chosen

Enter and `m` both await `mapAnimeDiscoveryResultToProviderNative` (unless deferred) and `enrichSelectedTitleIdentity` **before** `SELECT_TITLE` (`SearchPhase.ts` select tail and the menu branch). Browse has already closed, so the root slot is empty.

Until that dispatch:

- `resolveRootShellSurface` returns `"idle"` (`root-shell-state.ts`: no root content, playback not active).
- `RootIdleShell`'s preparing branch requires `view === "details"`. `SELECT_TITLE` is what sets that (`SessionState.ts`). It has not happened.
- `searchState` is `"ready"`, not `"loading"`, so the search loader does not show either.
- The frame is the idle welcome, or "Paused" on whatever title the previous session left in state.

Dwell prefetch hides this when the user rested on the row. A fast Enter, or a cache miss, shows the hole. The reducer is already built for a later fill-in: `SELECT_TITLE` clears `titleDetail`, and `SET_TITLE_DETAIL` upgrades the title when the catalog arrives, ignoring a late fetch for a different id.

### 4. The preparing loader ends before playback chrome begins

`RootIdleShell` documents `view === "details"` as the resolve window, and `view === "playback"` as a resting session. The phase does not keep that split.

`bootstrapPlaybackEpisode` dispatches `SELECT_EPISODE` at the end (`playback-episode-bootstrap.ts`). That sets `view: "playback"` and leaves `playbackStatus` at `"idle"` (`SELECT_TITLE` set idle; `SELECT_EPISODE` does not change it). The playback surface mounts only when `isPlaybackSessionActive` (`root-shell-state.ts`), which is loading, ready, or transport — not idle (`SessionState.ts`).

`SET_PLAYBACK_STATUS "loading"` happens later, inside `loadEpisodeContext`, and that call sits behind `resolveEpisodeSourceAuthority` (`playback-episode-iteration.ts`). Source authority can itself await the continue-online-or-local picker. When it does not, the user has left "Preparing {title}" and is on the idle panel while episode context, stream acquire, and the resolve gate run, until the loading dispatch.

Startup marks do not close the hole. `recordStartupMark("episode-bootstrap-started")` runs before `loadEpisodeContext`, while the shell is not on `LoadingShell` yet.

### 5. Playback bootstrap is a serial gate in the phase, not a shell

`PlaybackPhase.execute` awaits `gatePlaybackStart` (mpv / player dependency), then `bootstrapPlaybackEpisode`, then the episode loop (`PlaybackPhase.ts`). Before the "Where to start?" menu, bootstrap:

1. Starts catalog detail, then **awaits anime episode options**, then awaits the detail promise (`playback-episode-bootstrap.ts`). The detail fetch is parallel. The episode catalog is not.
2. Awaits `fetchSeasons` for non-native series.
3. May await `resolveNextHistoryEpisode`.
4. Only then opens `chooseStartingEpisode` or auto-picks.

The comment in that file says session-flow still owns season/episode rules "until the mounted root shell fully absorbs the picker stack." The title name and poster are known from the search result the whole time. The menu is the useful thing. It waits on catalog work the shell could show a title card under.

After the episode is chosen, `acquireEpisodeStream` awaits `playbackResolveWork.resolve`. Feedback during resolve is a callback (`onFeedback` → `updatePlaybackFeedback`), which does dispatch. The stage rail does not follow the timeline that wraps it (anti-pattern 6).

`readyEpisodeStream` then awaits skip timing before preparing the stream (`playback-stream-ready.ts`, "Await timing — stream resolve takes much longer so this is nearly free"). A provider hop that does not match the timing provider starts a **second** fetch on that line. A background retry exists only after this await, and only when timing came back null. Skip metadata is not the picture. Holding the player on it is the phase doing a service's job.

### 6. The resolve gate is serial, and the rail is not subscribed to it

`verifyCandidateStream` is the only resolve gate (`AGENTS.md`). `selectVerifiedStream` walks candidates with `await` inside the loop (`packages/providers/src/shared/resolve-gate.ts`). `direct-stream-source.ts` probes up to `RESOLVE_GATE_MAX_PROBES` (3) the same way. Each probe's budget is `STREAM_HEALTH_DEFAULTS.resolveGateTimeoutMs` (6000). The comment on that constant says one HLS gate is three sequential round trips, measured at 2.1–2.9s against a live dead mirror.

A timeout is **not** a refusal in the default lenient mode: `isStreamReachableForResolve` treats it as not proven dead, and the walk accepts the candidate unverified. The slow path is a definitive refusal (the first candidates are dead) followed by another probe. Do not "speed this up" by treating timeout as success in a new way, or by skipping the gate. Both are already specified, and both are load-bearing. Perceived speed here is overlap and copy, not a weaker verdict.

The shell's four-stage rail (`finding-stream` → `preparing-provider` → `preparing-player` → `starting-playback`) is derived by `buildPlaybackBootstrapPresentation` from `playback.startup.timeline` diagnostic events. `AppRoot` computes that inside `useMemo` whose dependencies are `playbackStatus`, `playbackDetail`, and the diagnostics service object (`ink-shell.tsx`). `recordStartupMark` only records a diagnostic. It does not dispatch. The rail and the honest stage sentence move when something else changes session state. `loading-shell-runtime.ts` still says `"preparing-provider"` will be connected when provider-resolution traces are plumbed in. The mapper exists. The subscription does not.

`useSessionState` in `AppRoot` selects the entire session. Every dispatch re-renders the root. A fix that dispatches on every probe tick will move the rail and also redraw the whole frame. `useSessionSelector` is already the narrow bus.

### 7. One root slot, and loading is not retained

`mountRootContent` replaces the previous session and settles it (`root-content-state.ts`). Browse and post-play stay mounted under an overlay (`isRetainableRootContentKind`). Loading, playback, and pickers do not. Leaving browse for a title therefore destroys the list. Cancel back to results remounts SearchPhase, which may await display context again (anti-pattern 2) before the same rows return.

`waitForRootContentSlot` is not a deadlock. It parks SearchPhase so a picker owned by a detached workflow is not evicted. The failure mode is a holder that never settles. The offline-library livelock fix is the template: park on a subscription, and make shutdown abort the wait.

### 8. Small critical-path awaits after the user already acted

- Favourite: the list toggles inside `router.run`, then the handler awaits `resolveMirrorTargets` before the note (`SearchPhase.ts` `onFavoriteSelected`). The comment says the message must match the list. The tracker clause does not have to block the heart.
- Calendar close awaits `config.update` and `config.save` before the loop continues (`SearchPhase.ts` after browse settles). A failed stamp only over-reports "new" next time. It is documented as best-effort and still sits in front of the next surface.
- `SessionController` dynamically imports `SearchPhase` and `PlaybackPhase` on every loop turn, after the user has already committed. That is cold work on the handoff, not on first process start.

Library shelves are a lesser cousin: `library-shell.tsx` keeps `loading === true` until `listCompletedEntries` and history both return, and the body is a loading row until then. The read is local. A skeleton of the filter and tabs can exist on the first commit. This is not on the play path.

## Quick wins

Each one is a shell or a dispatch change. None of them changes resolve-gate verdicts, episode identity, or history.

1. **Paint the chosen title before identity work.** On Enter and `m`, dispatch `SELECT_TITLE` from the search result the shell already has (name, poster, type), then await mapping and enrichment, then `SET_TITLE_DETAIL` / a corrected title. `RootIdleShell` will show "Preparing {name}" for the gap that is currently an idle frame. Dwell prefetch makes the await short when it hits. The dispatch is what makes a miss still look like progress. Same idea for `resume-continue-watching`, which also awaits `prepareReplayTitleForProvider` before `SELECT_TITLE`.

2. **Keep "Preparing" up until the loading shell is actually mounted.** Dispatch `SET_PLAYBACK_STATUS "loading"` at `SELECT_EPISODE` (or treat `view === "playback"` with status idle and an episode as the preparing loader, not the paused panel). Today the preparing branch ends at the episode dispatch, and `LoadingShell` begins a function later, after source authority. The idle panel in between looks like playback paused.

3. **Mount browse first for trending, surprise, random, and discover.** They already have shell callbacks (`onLoadDiscovery`, and the recommendation SWR path). Startup and the in-session actions should set a request flag the way `beginCalendarRoute` does, and let the mounted field stay interactive. Delete the await in `loadSearchRoute` from the path that runs while the slot is empty. History can keep awaiting: it opens a different surface on purpose.

4. **Return rows, then badges.** Dispatch or resolve `onSearch` / bootstrap with the hits and empty enrichment. Let the shell apply `loadBrowseDisplayContext` after paint and patch badges in. Stop replacing `displayOptions` with `SakuraLoader` once a list is on screen: keep the rows, and put the searching state in the header or the result subtitle. `BrowseLoadingBlock` stays correct for a first load that has no rows (cold start already does something better than a bare spinner).

5. **Subscribe the stage rail to the timeline, narrowly.** `recordStartupMark` should notify a small store, or dispatch one stage field that `useSessionSelector` reads. `buildPlaybackBootstrapPresentation` should not depend on the next unrelated `playbackDetail` write to notice a mark it has already recorded. Do not fan this out through `useSessionState`. While touching copy, the rail can show "checking source 2 of 3" from the gate's loop index. That is a service callback, same shape as `onFeedback`, not a second probe.

Adjacent, still small: dispatch the favourite note from `listService` immediately, and append the tracker reach when `resolveMirrorTargets` returns. Fire-and-forget the calendar visit stamp. Hoist the phase `import()` out of the session loop.

## Structural bets

### A. Mount-first is the phase contract, not a calendar special case

`SearchPhase`'s loop should open the shell with a request object for every route and for `-S` / bootstrap search. The shell owns the loading body, the live field, and cancellation. The phase stops awaiting `searchTitles`, `loadSearchRoute`, and `loadBrowseDisplayContext` before `openBrowseShell`.

`shouldDeferBrowseIdleContext` becomes the default whenever the first frame does not need that data. Idle rows, continue-watching, and release reconciliation already know how to arrive late (the empty-home path and the history healer).

The in-session route handlers that run after browse has closed are the design to retire. A route change is a prop on the mounted shell, not a reason to settle the slot.

### B. Playback chrome before the resolve gate, and the gate stays strict

The useful frame after commit is the title, the episode the user picked, and a stage line that moves. Catalog detail, season count, and anime episode options should fill that frame. They should not precede it. The bootstrap comment already names the end state: the mounted shell absorbs the picker stack. `chooseStartingEpisode` remaining inside the phase is why the menu cannot appear until `fetchSeasons` returns.

The resolve gate stays `verifyCandidateStream` on the candidate's own URL and headers. Structural work is:

- Overlap the first two **definitive-refusal** probes, or hedge the next candidate only after the first has failed. A timeout must still mean what `stream-health.ts` says it means. `hedgeDelayMs` was called out as unused in `.docs/research/2026-11-25-review-neon-performance.md`; re-check callers before building on that note. This note did not re-measure it.
- Pass probe index through the existing `onFeedback` path so the rail can hill-climb without a second health check.
- Start the player when the stream is prepared. Apply skip timing when it arrives, which is what the background retry already does for a null result. The first `await timingFetch` in `readyEpisodeStream` is the line that still treats timing as a gate. The comment that resolve is always slower is not true after a cache hit or a provider hop.

`gatePlaybackStart` can stay first. A missing mpv should fail before catalog work. It should dispatch the preparing title (quick win 1) so the failure replaces a title card, not an idle welcome.

### C. One progress channel, and browse survives under it

Session state (or a dedicated store the shell subscribes to with `useSessionSelector`) is the render bus. Diagnostic events stay a log. Startup stage, probe index, and "badges arrived" are state. `AppRoot` sampling `getRecent(40)` inside a memo keyed on status will keep drifting from the timeline no matter how honest `loadingStageCopy` is.

Separately, decide whether browse is retainable under the playback loading surface the way it is retainable under an overlay. Cancel-back-to-results would then uncover the same list instead of re-entering SearchPhase's pre-mount awaits. The slot code comments explain why pickers must not be retained (they are short-lived promises). Browse is not that. Retaining it is a state-ownership change: search draft, calendar request key, and selection index already live in more than one place (`browseQueryDraft` on the phase, local state in the shell). That is why this is a bet and not a quick win.

## What not to do

- Do not fabricate the next episode while the catalog is in flight. Continuation code already refuses an optimistic E+1 (`continuation-surface-policy.ts`, `history-bucket.ts`). A title card with "episode not chosen yet" is the honest hill-climb.
- Do not weaken `verifyCandidateStream`, shrink `resolveGateTimeoutMs` to make the spinner shorter, or mark a timeout as verified. The 6s budget exists because a short probe passes dead streams (`stream-health.ts`).
- Do not put a full-screen `SakuraLoader` on a surface that already has a list, a field, or a title. The component is the right glyph for an empty first frame (`SakuraLoader.tsx` is the bootstrap / resolve block). It is the wrong replacement for rows the user was just looking at.
- Do not dispatch high-frequency probe ticks through the full session reducer. `AppRoot` re-renders on every transition.

## Suggested order

Quick wins 1 and 2 remove the blank and the false "Paused" around commit. They are the same story: the shell should show the title from the moment the user commits until `LoadingShell` is up. Quick win 3 removes the browse unmount on discovery routes. Quick win 4 removes the badge wait and the list-replacement loader. Quick win 5 makes the existing stage copy visible during the long resolve.

Bet A generalizes 3 and 4. Bet B is the playback form of the same contract, plus gate overlap that must preserve refusal semantics. Bet C is the bus and the slot, and it is what keeps later progress work from turning into full-frame redraws or a remount loop.
