---
status: current
lastReviewed: "2026-12-29T03:48:27Z"
---

# Kunai — UX Architecture

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Use this doc when designing terminal interactions, keybindings, panels, command flows, and validation behavior.

The root status header maps both `idle` and `ready` to “ready”. Settled browse,
picker, and post-play surfaces must not use the unknown-status “Loading…”
fallback; searching and playback retain their own activity labels.

During playback and post-play, the header uses the shared content-identity
resolver: movies remain movies after stopping, anime films remain anime, and
YouTube videos retain the YouTube label even with movie-shaped catalog data.
Returning to browse restores the search-lane label.

## Design Goals

- keep the app fast for repeated daily use
- keep the interaction model consistent across flows
- keep important actions reachable from anywhere
- reduce avoidable user errors with structured selection and validation
- make failure paths understandable and recoverable
- add visual polish without introducing jank or blocking behavior

## Interaction Model

Kunai should behave like a terminal app shell, not a sequence of unrelated prompts.

### Core layout

- header for current context and status
- content area for the active workflow
- footer for stable core actions plus contextual hotkeys
- compact status strip for user-critical runtime state
- command bar for global actions
- overlays for secondary flows
- every page and picker sizes against `useStagePageSpace` (`width` / `rows`), not raw terminal dimensions — see `apps/cli/src/app-shell/stage/stage-page.tsx`
- playback surfaces should keep title, episode identity, provider, and subtitle state visible without making users infer where they are

### Fullscreen TUI consensus

- the app should read as one fullscreen TUI, not stacked floating cards on a terminal canvas
- there should be one dominant outer frame and one dominant content region
- nested bordered boxes should be treated as local sub-panels, not repeated full-width containers
- the shell should never rely on terminal scrollback for normal interaction
- if the terminal is too small for a workflow, show a resize blocker instead of half-rendering
- content should win over chrome as space gets tight:
  - primary list or active workflow
  - local context strip
  - companion preview
  - secondary helper copy
- companion panes should appear only when the viewport can support them without crowding the main task
- when a provider or result does not have real detail data, the shell should show a light preview rather than pretending there is a richer details state
- the fullscreen hierarchy should stay stable across browse, picker, overlay, and post-playback states

Failure panels are static: no decorative animation runs over the error or its
recovery controls. Provider failures expose a direct provider choice and preserve
the failure when that picker is cancelled; a verified choice retries through the
normal resolve path. Failure in one provider does not mean the title is absent
from every provider.

### Command philosophy

- `/` is the global entry point for actions
- post-playback should always expose a direct path back into a fresh search without quitting the app
- common operations should have short command aliases
- discovery commands should be explicit and safe:
  - `/recommendation` loads personalized discovery
  - `/calendar` loads releases airing today without provider resolution
  - `/random` spins a small browse tray and never starts playback by itself
- commands should be discoverable rather than hidden
- command ownership should live in one global router, not in each component independently
- `/` should stay available in every interactive state, including picker and filter flows
- command palettes should preserve the underlying filter or search text and restore focus exactly where the user left it
- command palettes should be lightweight overlays anchored under the header, not full-screen mode switches
- command palettes should open with an immediately highlighted default action and still support zero-typing keyboard browsing
- command palettes should group actions by `Global` and `Context` rather than by implementation source
- command palettes should imply the recommended action through default highlight rather than extra “recommended” noise in every row
- command palettes should also match locally-known titles (`JUMP TO`) once the input is at least two characters — titles are read from local state only (history, queue, followed, lists, playlists), never the network. Rows rank in this order: exact command, command prefix, local-title prefix/word-start, fuzzy command, fuzzy title; a command exact/prefix match suppresses unrelated fuzzy command noise. The title section collapses on empty input; a title pick lands on the same title→episode flow a browse selection uses. In Browse, a query of at least two characters with no exact/prefix match appends `Search catalog for "<query>"` last; that row owns initial Enter and reuses the current lane's normal search path

Search and palette Enter submit the editor's current input draft even when text
and Enter arrive before React commits a frame. Pending palette text resets the
selection to the first match (or the final catalog-search fallback when that
fallback is the deliberate default); it must never execute a command from the previous
query. This applies to Browse and the shared picker/post-play input hook.

### The opening

The first interactive start without a target plays the opening (`playOpeningOnce` in
`app-shell/workflows/welcome.ts`), before the missing-player page. `/welcome` plays it again.

- It counts as seen from the moment it starts. A config file from before it existed also
  counts, so an update never stops anyone at the door.
- Everything on screen is one painting, relit in code (`opening/light.ts`). Kitty and Ghostty
  get pixels; every other colour terminal gets half blocks. There is no picture in plain mode,
  over SSH, or under 56×20, and then the words have the screen.
- It runs on a clock, not a frame count, so a slow terminal drops frames and stays with the sound.
- Reduced motion shows the lit picture at once: no film, no blinking, no music.
- It writes `theme` and `defaultMode` only when someone finishes, and `sounds` when they press
  `m`. It never touches the analytics question.
- Sounds are synthesized (`packages/design/src/opening/score.ts`) and played by whatever the computer has
  (`infra/sound/player.ts`). Outside the opening only petting Kanna
  and a finished download make one, and a download stays quiet while a video plays. Moving about stays silent.

### Hotkey philosophy

- `Ctrl+C`, `/`, `Esc`, and `?` are always-global
- hotkeys are contextual, not globally modeful
- use direct keys for high-frequency actions only
- do not hijack normal text-entry behavior
- if text input is focused, normal typing wins except for `Ctrl+C`, `/`, and `Esc`
- non-text states may expose direct hotkeys alongside `/`, but `/` is still the universal fallback
- prefer explicit leader mode over hidden timed key chords
- if an action is unavailable, show why instead of silently ignoring the input
- mode actions should be phrased by destination, like `Anime mode` or `Series mode`, instead of generic toggle wording

### Destructive confirmations

All destructive row or collection actions use `ConfirmStrip` and the shared
`resolveEscStack` ladder. Arming never mutates; `y` is the only keyboard
confirmation, while `Esc` cancels the strip before filters, pickers, panes, or
the overlay itself. While armed, the footer is reduced to `[y] <verb>` and
`[esc] cancel`; executing ignores input; failures keep the message visible until
`Esc` dismisses it. Targets are stable row IDs and are reconciled when the row
list changes, so moving the selection or reordering a list disarms the strip
instead of deleting the wrong row.

Destructive list-picker actions share this model. The lists of your things
(calendar, history, Up Next, playlists, saved, downloads, notifications) go one
step further: letters always type, `Del` removes at once with `Ctrl+Z` to undo,
and only what cannot be undone (deleting a file, clearing Up Next) asks, with
Enter to do it and Esc to keep it. See [keybindings.md](./keybindings.md).

### Optional terminal mouse input

The Ink shell owns one paused-mode stdin facade in `app-shell/mouse/`.
It preserves wire order, including an expired incomplete-report tail: Ink receives preceding keyboard bytes before a later
mouse report is dispatched, including reports in the same chunk or queued
under one readable event. It never adds
another `data` listener to the real TTY. Tracking requires both stdin and
stdout to be TTYs, excludes `TERM=dumb`, and can be disabled with
`KUNAI_NO_MOUSE=1`. Session disposal releases subscriptions, hit regions,
pending parsing timers, and the process-exit hook on normal or rejected exit.
Incomplete reports and ambiguous Escape prefixes are held for at most 50 ms of
idle time, then released unchanged; pending input is also capped at 64 characters.

In Browse the pointer moves the selection as it passes over a card or row, and
one click plays it. Where nothing hovers (a phone tap), the first tap selects
and the second plays.
Clicking the search field restores text focus. Wheel input over ordinary results clamps at the first
and last row; keyboard arrows retain their existing wrapping behavior.
These high-frequency interactions repaint immediately without animation.

Local overlays, the command palette, and root-content suspension remove
covered result regions from hit-testing. Press and release must belong to the
same stationary region and button; dragging cancels activation. Unrelated
renders preserve a pending click. Re-measurement uses Ink layout coordinates
plus one terminal cell; this assumes the fullscreen shell renders no `Static`
output above the live region.

The lists of your things use select-then-activate too, with a right click for a
row's actions and a drag to reorder. Rows carry stable IDs through the shared
Enter/mouse activation path; only the visible window renders and registers. The
command palette removes list pointer ownership. A row that is starting gives feedback without claiming
or closing the overlay.

Everything that can be clicked answers the pointer before the click. A `MouseTarget` with
`onClick` needs `lift`, `feedback`, `render` or `onHover`, and
`apps/cli/test/unit/architecture/hover-coverage.test.ts` fails without one.

`Ctrl+G`, or a click on Home in the header, goes back to the home screen from anywhere. During
playback it stops the video and keeps your place. It waits while a settings action is running.

Other surfaces currently receive unhandled vertical wheel reports as arrow
keys. That is a keyboard fallback, not complete pointer support for their
controls. Player-window controls must add their own tested pointer ownership before claiming click parity.
Incomplete reports expire after 50 ms idle or 64 buffered bytes; expiry
returns held bytes rather than silently swallowing later keystrokes.

### Browse

Browse is one stage with three views: home, results and title. Rules that hold in all of them:

- **Letters search.** A letter typed anywhere in Browse goes into the search
  box, so no letter is a shortcut. Actions on the title in focus live in the
  `/` palette and as buttons on the title view.
- **Enter plays** the card or row in focus. On home it resumes that title.
- **Esc goes back** one view: title to results, results to home.
- **Browsing never animates.** Only the picture changes, after the selection
  rests.
- Consent, updates and warnings never take over this screen.

Home shows what is on this machine: continue, new, saved, then discover. It
never waits for the network. The picture behind it is
`stage/stage-backdrop.tsx`; its shade is baked into the pixels by
`stage/stage-scrim.ts`, because a terminal has no layer between text and a
picture. Terminals without Kitty graphics get the same layout on flat ground.

### Categories

`/categories` (aliases: `browse`, `genres`, `genre`, `category`) opens a calm
multi-column grid of `Good places to start`, `Yours` (saved filters), `Genres`
and `Decades` (both read straight from `filterGroupsFor`). On `YouTube`, it
shows YouTube's searchable catalog types (`Videos`, `Playlists`, `Channels`) and
any saved YouTube filters. Picking any category runs the normal search with those filters —
no second search path — so results, filter chips and `Esc` behave identically to
a typed search. On filtered results, `/save-filter` asks for a name (offering
the filter words). The prompt warns about invalid tokens. Kunai saves the valid
choices in `saved-filters.json` under the config directory and confirms the save
after the write succeeds. If the write fails, the list reloads from disk. Each
lane, including YouTube, shows its saved filters under `Yours`. On `/categories`,
`Del` removes a saved filter and `Ctrl+Z` restores it.

### Session undo (`Ctrl+Z`)

- `Ctrl+Z` undoes on every surface. The strip advertises it (`added to queue · Ctrl+Z undo`), so there is no standing footer entry. Surfaces without a text field also accept a bare `z`.
- the strip lives in the single transient row at shell root, so it renders identically across browse, post-play, playback, and overlays. It expires after ~8s and never steals focus.
- undo is in-session and local-only: it restores the local SQLite state the action changed — queue rows (ids + positions), list membership, followed-title preference, history rows — to exactly the pre-mutation state. Side effects that already escaped (flushed tracker sync, queued downloads, mpv progress writes) are out of scope; the strip never claims to undo them.
- only actions with a clean inverse are journaled. A fake undo is worse than none — ops like queue-session restore across sessions are deliberately not undoable.
- a bare `z` loses to every text-input owner, and Browse is always one: there it types. With nothing live, both keys are a silent no-op.
- if the entity changed elsewhere after the action (a row was played, re-followed, re-queued), undo does not overwrite the newer state — it pops the entry and says why (`can't undo queue add — queue changed since then`).
- the confirmation line (`undid queue add`) is itself not undoable — undo is never journaled.

### Contextual tips

Shortcut coaching is earned, not ambient. A tip fires only after the user did
the thing the long way — picked a command out of the `/` palette that a plain
keypress would have reached — and only on a surface where that key is actually
live. Three first times earn one too, because no command leads to them: a first
click on a result, a first saved title, and the first picture in the player,
which shows its own line in the mpv window (`MOMENT_TIPS`). The contract:

- **once-ever.** Each tip id shows at most once, then never again. The seen
  set lives in `config.json` (`seenTips`, next to `tipsEnabled`), persisted
  before the line renders so a crash can only cost a tip, never repeat one.
- **dismissible.** The Settings → General → "Tips" boolean turns the
  feature off entirely without burning the seen set; "Reset tips" clears `seenTips`
  so previously shown tips can teach once more.
- **lowest priority.** Tips render on the same transient row as alerts,
  toasts, streaks, and digest — last in line, so a coaching line can never
  displace feedback about something that just happened.
- **never under focus.** A tip does not fire while an overlay or picker owns
  the screen. Root-owned overlays therefore do not wire the trigger at all.
- **honest.** Copy resolves the real chord from the keybinding registry at
  render time (`bindingId → glyph`), so a rebound key can never drift the
  text. A candidate tip whose key is not bound on that surface — or whose
  command is not in that surface's palette — is not a tip and does not ship.

Map: `apps/cli/src/domain/session/contextual-tips.ts`; copy, arming, and
catalog: `apps/cli/src/app-shell/contextual-tips.ts`.

## Selection Over Freeform Input

If the app already knows the valid options, the UI should present those options instead of asking the user to type raw values.

This applies especially to:

- providers
- seasons
- episodes
- subtitle tracks
- settings choices

Search query and command input remain valid uses of text fields.

Settings secret and URL fields use a dedicated `inputMode` buffer in
`apps/cli/src/app-shell/settings/` — never the shared picker `filterQuery`.
Enter on a text row opens edit mode; a second Enter commits; Esc cancels.
Every configurable registry row declares its persisted config keys and an
effect-timing contract (`immediate`, `next-playback`, or `next-launch`) based
on the real consumer. The focused row shows the short tag (`applies now`,
`next playback`, or `next launch`). Rows are fitted to one terminal line at
narrow widths: one focus glyph, the label truncates before the value, and the
value never wraps. Rows overridden by env vars show an `(env)` badge and
cannot be edited in-app; Space/Enter leaves config unchanged and explains the
lock inline as `Set by KUNAI_…; unset it to change here`.

## Panels And Overlays

Preferred overlay or panel flows:

- settings
- history
- diagnostics
- provider switcher
- season picker
- episode picker
- subtitle picker

These should feel like parts of the same application, not separate tools launched from the side.

Browse should prefer shell-hosted panels for lightweight secondary flows such as:

- provider switch
- settings
- help
- about
- history snapshot
- diagnostics snapshot
- selected-title details and overview

This keeps the user anchored in the current query and result list while they inspect or adjust nearby state.

Title details should be honest about data quality:

- show overview, poster availability, rating, episode count, and provider facts when the source returned them
- promote local progress, offline availability, and broken local artifact state near the title summary when known
- show calendar entries as release facts, not playable guarantees
- show cached offline-ready History continuation as an explicit local action only when a durable
  downloaded job is addressable; Enter may launch that local file, while ordinary History actions
  retain their online intent
- show explicit unavailable placeholders when a provider-native result does not expose those fields
- keep actual Kitty/Ghostty image rendering outside the Ink render tree until the image-pane service owns layout, clearing, and flicker control
- never require image support for selection, playback, or episode navigation

External link labels are sanitized for terminal rendering. Their targets stay
opaque through the details model and `l` shortcut: display sanitization must not
rewrite the URL being opened. The shared desktop opener rejects raw control
characters and permits only its explicit URL schemes on every platform.

Post-playback should use the same rule for lightweight panels so provider changes, history, diagnostics, help, and about do not break the user out of the current title context.
Settings should follow that same in-shell rule for browse and post-playback shells, even while deeper season, episode, and subtitle flows still finish their overlay migration.

Overlay behavior should stay disciplined:

- one primary overlay at a time
- one child picker or confirmation above it when needed
- `Esc` closes only the top overlay
- unrelated deep overlay chains are a smell
- `Esc` must never act like confirm or implicit playback start
- pickers should preserve their local filter, selection, and scroll state when command overlays open and close above them
- overlays and pickers should be windowed to the viewport, not allowed to push content into terminal scrollback

### Routed surfaces mount before they load

`--offline` seeds the Library overlay before Ink mounts, so the first frame
opens at the requested destination. `--setup` keeps priority. Startup maintenance and history identity backfill wait for
Ink to flush its first frame before entering the background scheduler.

A surface that owns a route must exist before its I/O starts. The calendar is the reference
implementation:

- `/calendar` opens a list (`apps/cli/src/app-shell/lists/calendar-list.tsx`) at once, showing the
  schedule kept from the last visit. The new one is loaded underneath and takes its place, so there
  is something to read before the network answers.
- Loading says so in the list; an empty list, a failed load and being offline are three different
  screens, each with its one next step. A failure offers "Try again" and keeps what was shown.
- Closing the list aborts the request. An aborted attempt never writes results or the visit stamp.
- Cancellation outranks source outcomes underneath: `loadCalendarResults` settles only the source
  operations that actually exist, re-checks the signal after `allSettled`, keeps partial success
  usable, and raises a bounded `AggregateError` when every real source failed.
  `ResultEnrichmentService.enrichResults()` takes the same signal and refuses to seed its cache
  from an abandoned attempt.

### Catalog filters

The films and series lane includes both kinds, including when someone types `mode:series`.
Discovery alternates films and series by default and for Most popular first. Best rated
and Newest first rank them together. Best rated starts at 3,000 votes for films and 1,500
for series. Narrower searches and a rating cutoff without rating order use lower thresholds.

TMDB discovery can match a different runtime from the one shown on a film's page.
Length searches check library filters first, then read up to twelve film details at once.
They stop at twelve verified films, the end of the catalog or four pages. Failed runtime
lookups leave a warning alongside verified results. If all fail, the search reports an error.
With title text, TMDB returns genre IDs and original language but no runtime, so the results
line marks length as ignored.

AniList years use the start date, including both ends of a range. A rating of 8 includes 80.
Genre choices must all match. AniList returns matches for any requested genre, so Kunai
checks the returned genres. When local checks leave fewer than 12 titles, the search can
read up to three more pages in one round under the same cancellation signal.

Search records applied and unsupported filters by `FilterStateKey`. Browse uses the same
words as the panel, marks ignored or partly ignored keys, and trusts earlier decisions even
when a preview lacks a year or rating. Library filters use local facts before a numbered pick.
YouTube needs search text to use a content type.

Browse shares cancellation between Popular and submitted searches. Removing a filter
while a search is loading starts a fresh search for the remaining words and filters.
Clearing the last one cancels the pending request. A late answer cannot replace the
current session results or enter search history.

Startup and Enter store the full query including filter tokens. Offline, only the title
words are matched against downloads and history. A completed search with no matches
keeps its recovery actions when browse remounts, even if the user entered the filters
in a different order from the panel. Changing the query clears the previous results
before the new search runs.

`-S --json` parses the same filter tokens. Its `filters` field lists applied and
unsupported keys. Library filters appear under `unsupported` because this path has
no library context. Parser warnings and partial runtime failures appear in `warnings`.

### Search type-ahead suggestion band

The browse shell owns a bordered suggestion surface anchored between the query field and the
divider (`app-shell/suggestion-band-ui.tsx`). It answers after roughly two typed characters,
before Enter. It has its own surface fill and visible Suggestions label, separate from submitted
results. The viewport bounds its row window; moving the highlight keeps that row visible.
The selected preview reuses the suggestion's title, metadata and provenance badge. It makes no
extra metadata request and loads no poster. Title rows advertise Enter/open and Ctrl+O/details;
query-history rows advertise Enter/search. The shared row-count helper includes the border,
heading and three preview rows in browse's result-window budget. Long titles and metadata use
terminal-cell budgets and preserve complete graphemes. Selecting, typing and dismissing repaint
immediately; static pending skeletons appear only while a catalog request is outstanding.

Sources and async contract:

- Two layers merge into one ranked band — pure logic in
  `domain/search/suggestion-engine.ts`: prefix match > word-boundary > subsequence, recency as
  the tiebreak, catalog rows deduped against shown local titles.
- Query histories are partitioned into anime, series/movie, and YouTube files. Every active
  caller supplies its mode; unclassified legacy queries stay preserved in their original file
  rather than leaking into all modes. Local title suggestions are filtered to the active lane.
- Local layer is synchronous and free: past submitted searches, watched titles, followed titles,
  and list/playlist rows (`app/search/search-suggestions.ts` materializes them as
  `SearchSuggestion<SearchResult>` — every row's `value` is a real SearchResult).
- Remote layer is ONE call into the fast registry catalog for the lane —
  `apps/cli/src/services/search/suggest-titles.ts` resolves `getForProvider(provider)` first (AniList for anime providers,
  same as `searchTitles`), then the registry default (TMDB). It never runs the provider-lane
  search walk, never enriches, never resolves a provider or probes a stream. YouTube mode has
  no registry catalog, so the band shows local rows only — provider-native search is too heavy
  per keystroke.
- `app-shell/hooks/use-search-suggestions.ts` debounces ~300ms, aborts the superseded request,
  and gates commits by request id and mode/provider scope — a stale response can never
  overwrite a newer draft or lane's rows. Changing providers cancels and restarts the debounce
  even when the text stays the same.
  Local rows paint in the same frame as the keystroke; while the catalog call is in flight the
  catalog section shows dim `░` skeleton rows.
- Zero remote hits leave local rows plus a `keep typing · ↵ search anyway` hint; a catalog
  failure settles silently to local-only. The band is an enhancement, never an error surface.

During playback bootstrap, pending or explicitly disabled subtitles use neutral
status text. Resolved tracks are available inventory until mpv confirms selection;
a missing track or failed lookup is a warning, not an ordinary loading state.

Keyboard contract:

- The band never steals focus — it is not a focus zone. Typing always edits the draft; the
  query field keeps its cursor.
- `↓` from the query highlights the first suggestion; `↑`/`↓` move inside it. `↓` past the last
  row exits the band and continues the normal path (results → list, empty → idle rows / query
  history). `↑` above the first row drops back to plain typing.
- `Enter` on a highlighted suggestion commits it through the exact pipeline a results-list row
  uses — `onSubmit(value)` for title rows (session routing, episode flow unchanged) or a real
  `runSearch(commitQuery)` for history/query rows. Plain `Enter` with nothing highlighted still
  runs the submitted search. `Ctrl+O`/`Shift+Enter` open the details sheet for the highlighted
  suggestion, same as a list row.
- `Esc` dismisses the band for the current draft first; the next `Esc` resumes the existing
  ladder (narrow filter → chips → clear query → cancel). The next keystroke reopens it.
- A dim ghost completion trails the cursor at end-of-line from the top suggestion; `→` or `Tab`
  accepts it. Mid-text `→`/`Tab` behave exactly as before.

Suppression — the band simply does not exist:

- command mode, any open overlay, loading/searching states, and playback or
  post-play surfaces (the band lives inside browse only).
- blocked/ultra-compact terminals — same `<40 cols / <16 rows` threshold as `viewport.ultraCompact`. Portrait phones (40–55 cols) get the narrow single-column track rather than the blocker.
- a draft below 2 chars, a draft equal to the submitted query (bootstrap `-S` results and
  preserved-search remounts land here — the band stays quiet until the user edits).

Mode and lifecycle seams:

- Series and anime both use the fast registry contract; the provider's catalog identity picks
  TMDB vs AniList, and a picked suggestion's `resolvedLane` stamps the same way committed
  results do, so a watched anime row picked in series mode still replays in anime mode.
- `/search` resolves through command mode first — the band is suppressed while the palette is
  open and resumes on the resolved query's next edit.
- `KUNAI_REDUCED_MOTION` / `NO_MOTION`: the band renders in the keystroke's frame and the
  catalog debounce drops to zero — no staged animation exists and none is simulated; the
  request gate still coalesces superseded drafts.
- No 1-9 quick-pick: digits are always query characters, never filter or suggestion shortcuts. Active filters appear under the search box as plain words (never raw `genre:` tokens in the box); `Backspace` in an empty box or clicking a filter removes it. `Ctrl+F` and `/filters` open the same filter panel, where typing finds choices across groups or narrows loaded rows when opened over results.

### Title control is the one action policy

`app-shell/title-control/title-control-actions.ts` is the single source of
truth for which actions a surface offers. Surfaces are `browse`, `library`,
`loading`, `playing`, `post-play`, and `history`. The per-surface lists are
**allow-lists**: an action omitted from a surface is filtered out before its
`when()` predicate runs, so adding an action to a surface means adding it to
that surface's list.

A capability switched off in config removes its actions outright rather than
disabling them — a permanently greyed row with an unchangeable reason is noise
on every menu. `downloadsEnabled` is the first of these, and it now applies on
every surface rather than only where a second policy happened to check it.

`domain/media/media-action-policy.ts` holds only the `MediaActionId`
vocabulary shared with `MediaActionRouter`. It does not decide what a surface
offers; a second policy that did was removed after it was found to have no
callers.

History is a special case worth knowing about. The shell's action handlers
resolve the session's current title, which over a history row is whatever sits
highlighted in the list behind the overlay. So the history overlay _picks_ from
the menu without running it (`pickTitleControlShellAction`) and re-dispatches
row-scoped actions through `MediaActionRouter` with that row's media item. The
`history` allow-list is therefore deliberately narrow: it carries only actions
that can be aimed at a row.

### Enter on a rested title plays; menus stay one key away

Plain Enter on a browse result is the play key, not the menu key. The contract
lives in `apps/cli/src/app-shell/title-control/smart-auto-launch.ts` and is
resolved once per entry in the playback episode bootstrap
(`apps/cli/src/app/playback/playback-episode-bootstrap.ts`):

- a live resume position plays in place — no second prompt;
- a finished last episode plays the next unwatched episode when one is known,
  resolved through the same loader the starting menu would have run;
- a partially-watched movie resumes the same way;
- everything ambiguous — first watch, no saved position, a failed provider, an
  explicit `m` — opens the starting-point menu. `m` always opens it: that is
  the documented way out of auto-entry, carried on the title as
  `forceStartingMenu` so a plain Enter one key later still auto-plays.

Dwell prefetch (`app-shell/hooks/use-dwell-prefetch.ts` →
`app/search/prefetch-browse-entry.ts`) exists to keep that Enter cheap: ~500ms
after a result row stops moving it warms the exact chain select+playback pays —
provider-native mapping, identity enrich, title detail, and the episode catalog
(provider `listEpisodes` for anime, `fetchSeriesData` for TMDB series). It is
latest-wins (a moved cursor aborts the in-flight warm), silent on every
failure, session-deduped per result, a hard no-op while offline or on YouTube
rows, and it never fires mid-navigation. It writes no session state — it only
fills caches the real path already reads.

### The browse home return loop

An empty query is the home screen. `browse-idle-context.ts` gathers what is known locally and
`apps/cli/src/app-shell/stage/home-shelves.ts` turns it into shelves of cards: Continue, New and
Saved. A title gets one card: where someone stopped wins over its place in Up Next. "New since
your last visit" counts provider-confirmed releases newer than `lastCalendarVisitAt` (the same
anchor the calendar uses, so a first-ever visit claims nothing) and leaves muted titles out. It
opens the calendar on Yours. A shelf with nothing in it is absent. Everything on home draws
instantly from local data.

## Picker Filtering

- filterable pickers are the default for season, episode, provider, subtitle, history, and settings flows
- fixed action dialogs use compact picker chrome: at most six rows hide the filter by default, while callers may declare `filter: "always"` or `"never"`; arrows still wrap, positional number keys activate rows, and explicit letter shortcuts remain available
- data-driven pickers that can grow beyond the compact threshold keep type-to-filter behavior
- picker filtering should keep terminal-style editing semantics where practical
- if a picker filter is non-empty, the first `Esc` clears the filter and the second `Esc` closes the picker — unless a destructive confirmation is armed, because confirmation cancellation is always higher priority
- a picker opened from a title keeps that title and its artwork on screen, with one short
  context line, like `Season 2, 12 episodes`
- picker rows should stay dense and single-line by default
- selected-item detail should live in a companion or selection panel, not by expanding every row
- when a picker is active, the picker owns interaction but should keep a lighter selection or companion panel visible when space allows

## Validation And Reliability

- UI actions should dispatch validated commands
- async work should surface clear status changes
- disabled states should be explicit
- recoverable failures should offer direct next steps
- diagnostics should be accessible to users, not hidden behind debug-only knowledge
- first-run dependency issues should surface inside the shell before escalating to a dedicated setup overlay

Playback command vocabulary is intentionally narrow:

- `restart` / `replay` is local playback control. It starts the same episode from the beginning and should not force provider refetch by default.
- `recover` is repair. It treats the current stream as suspect, refetches the same playback intent, and resumes near the last trusted position before trying fallback.
- `refresh source` is an advanced diagnostics action. It may try a fresh provider resolve, but it must preserve the current playable cached stream when no better source is found.
- `fallback` changes the provider after recovery fails or when the user explicitly asks for another provider. It is session-scoped — the durable per-title preference path is the `/provider` picker. Same-provider source failover is a separate mechanic and should stay visibly distinct in copy.

Short-lived playback feedback should use mpv OSD plus shell status text for non-blocking outcomes such as `No fresher source found. Continuing current stream.` Full loading or error screens are for broken playback, not healthy-playback refresh misses.

## Settings Behavior

- committing a settings row writes config immediately; the runtime effect follows the row's declared effect timing
- A rejected settings save reports its error in the shelf and diagnostics.
  Immediate, debounced, and final-on-close saves share one rejection boundary;
  a final save after the shelf closes records diagnostics without updating it.
- `Esc` cancels active text input, backs out of submenus, or closes the
  settings shelf; it does not roll back values already applied to config
- label settings by effect timing:
  - immediate / applies now
  - next playback
  - next launch
- avoid restart-required settings unless there is no safer option
- recovery behavior should be configurable through explicit user-facing patterns rather than buried in hardcoded fallback logic

Recommended recovery-pattern values:

- `guided`
- `fallback-first`
- `manual`

## Status Density

Show compact always-visible state for:

- provider
- mode
- current title and episode
- subtitle state
- resolve state
- memory RSS

Keep deeper detail in a diagnostics overlay:

- cache / prefetch / fresh scrape / API path
- source refresh / recover / fallback decisions
- subtitle source and selected track
- language switch path, especially whether the request was an mpv soft-subtitle switch, cached stream reload, or provider lookup
- scrape timing
- retry and fallback history
- capability state for `mpv`, Playwright, and image backends
- offline runway, storage-reserve pauses, and maintenance waiting reasons; expose bounded
  decision summaries only, never local paths, stream URLs, request headers, or subtitle URLs

Autoplay and next/previous actions should follow real episode availability from provider or metadata catalogs, not guessed episode numbers.

## Setup Guardrails

- auto-detect missing dependencies
- never silently install system dependencies
- prefer an inline blocker card first
- open a setup overlay only when the user asks for detail or installation
- support `Install`, `Skip`, and `Don’t ask again`

## Visual And Motion Rules

- fullscreen text and cell-based graphics use incremental Ink rendering with
  a 60 FPS ceiling. Plain output and independently painted graphics use their
  existing repaint paths
- companion text is readable on the first frame. Brief reactions animate its
  adjacent mark and stop their timers when they settle
- polish should support comprehension, not distract from it
- use subtle transitions for overlays, loaders, and status changes
- keep motion interruptible and cheap
- treat Kitty/Ghostty graphics as an enhancement, not an assumption
- do not auto-fallback to terminal block-art poster renderers; show a clear unsupported state instead
- load posters lazily and never block interaction for them
- preserve a strong plain-text fallback path
- footers should avoid long horizontal action sentences
- default footer layout should be two lines:
  - line 1: current task, optionally with one short context suffix
  - line 2: 3-4 live shortcuts plus `/ commands`
- minimal footer mode should keep line 1 and collapse line 2 into a smaller shortcut strip
- footer density should be configurable between `detailed` and `minimal`
- the footer should show only actions that are usable right now
- disabled actions belong in the command palette and help overlay, not the persistent footer
- the command palette should temporarily replace footer content with palette-specific guidance while open
- quit should use a brief exit treatment, not a long goodbye screen
- preferred exit treatment:
  - soft shell dim
  - footer drops away first
  - optional tiny mascot reaction
  - one short closing line
  - total runtime under roughly `180–220ms`
- `Ctrl+C` should remain near-instant and should not wait on decorative exit motion
- reduced or minimal modes should simplify or skip exit motion entirely
- high-frequency shell actions like picker navigation, command palette open, and search focus should avoid decorative animation
- fullscreen transitions should favor instant layout stability over flourish
- the shell should feel denser and calmer over long sessions, especially during episode browsing and repeated picker use

## Shell To Phase-Loop Intents

The Ink shell hands playback intents to the app phase loop through a **promise
bridge**: `waitForRootQueueSelection()` / `resolveRootQueueSelection()` in
`apps/cli/src/app-shell/root-queue-bridge.ts`, the same shape in
`root-history-bridge.ts`. The route awaits the bridge and returns a result the
phase loop plays.

**Use the promise bridge for any new intent. Do not add a staged module
global.** A staged global is read by exactly one route, but overlays open from
more than one place. Under an old staged global, the route that never read the
value made "play now" silently do nothing, and the stranded intent later fired
against an unrelated session.

A list opened directly has no awaiter, so it delivers the launch itself, always
through `apps/cli/src/app-shell/lists/launch-from-list.ts`: an awaited opener
gets its result, a browse or after-play screen settles with the launch, and live
or resolving playback receives a stop-backed `switch-title` intent that the
phase loop consumes after the stop/resolve abort. Whatever the mechanism, an
intent has to work on every path that can open the surface.

## Anti-Patterns

- mixing multiple interaction models in the same primary flow
- hidden timed key windows
- blocking setup wizards for common adjustments
- asking for raw values when structured data already exists
- decorative animation that delays interaction

## Playback command input ownership

Shared frame footer controls use the current enabled actions. Their measured regions disappear
when the frame is locked, a root overlay covers it, or the local command palette opens. A press
shows a static `▾` and fill until release; dragging or moving the target cancels both feedback
and activation. Optional idle-motion reports show hover, without requesting new terminal modes.
Keyboard paths remain visible on each control, and no timer delays activation or fabricates hover.

Loading footer clicks pass through `resolvePlaybackShellInput`, the same capability guards as
keyboard input: cancellation requires a cancellable operation, Stop uses the player handler,
and fallback requires an available provider and handler. `/` opens the local palette. Slash-labelled
provider controls share palette Enter's enabled-command check; an unavailable provider command
opens its filtered palette and disabled reason. Provider choice therefore remains discoverable
during resolution without enabling a blocked switch. Recovery adds one guarded Recover control;
unavailable callback-backed controls are omitted rather than accepting a silent no-op.

Bloom and stage shimmer run only during a visible, actual wait. Recovery, covered loading,
and healthy playback are steady. Existing `KUNAI_REDUCED_MOTION` and `NO_MOTION` policies keep
waiting feedback static too. This does not add animation to keyboard or pointer actions.

`LoadingShell` mounts its playback input reader inside `ShellFrame`, below the
command-mode context provider. While the palette is open, letters and Escape
belong to it; closing the palette restores playback shortcuts. On a cancellable
resolve, the first Escape closes the palette and a subsequent Escape cancels
the resolve. The regression suite delivers Ink's pending-Escape callback
explicitly instead of waiting for its timer.

### Multilingual terminal text

Display helpers sanitize provider text before measuring it with Bun's terminal-cell
width calculation. Truncation walks complete grapheme clusters, so combining
accents, flags and joined emoji stay intact. Padding and ellipsis placement use
the same cell budget as CJK titles. Surfaces reuse
`apps/cli/src/domain/text-display.ts` rather than counting code points or UTF-16 units.

The lists of your things also require a prior mouse click on the same selected row
before launching playback. Keyboard input, scrolling and disabling the pointer
owner clear that intent.

Browse requires a prior pointer click on the same selected title before opening
it. Preselected rows, keyboard navigation, scrolling and covered content do not
authorize pointer activation.

## Watching hierarchy and feedback

The five playback screens share one layout in `apps/cli/src/app-shell/stage/`:
the title's artwork behind everything, a large line on top, one row of keys at
the bottom. What they say comes from `playback-facts.ts`; the components only
arrange it.

- **Finding** (`stage-finding.tsx`) names the source being asked, its step and,
  after five seconds, the time taken. A failover keeps the source that failed
  above the one being tried. Internal progress notes never reach this screen;
  only notes ending in `…`, such as `Cancelling…`, replace the step.
- **Playing** (`stage-playing.tsx`) is a remote for the player: position, time
  left, what comes next, and the tracks in use. `b` appears as a button only
  while the playhead is inside a part the player can skip. A live stream has no
  timeline. A player Kunai cannot reach (Android) gets one line instead of track keys.
- **Up next** (`stage-next.tsx`) shows the countdown, from
  `SessionState.autoNext`. `n` starts now, `q` stops here, `a` turns autoplay off.
- **After** (`post-play-shell.tsx`) and **failed** (`ErrorShell`) lead with what
  happened and the action `Enter` or `r` takes.

A playback phase that ends in an error always shows the failed screen
(`present-session-failure.ts`): `r` replays the episode, `p` picks another
source, `Esc` goes back. It must never leave `playbackStatus` on `loading`,
which would keep the finding screen up over a session that has moved on.

Full host, error and retry evidence belongs to diagnostics.

Tracks uses a rose band for focus and a checkmark for the applied option. Labels
and values reserve separate cell budgets; subtitle Off is first. Quality Auto
means best available from the selected source, not a claimed bandwidth measurement
or adaptive bitrate guarantee. A session choice carries through stream changes
without overwriting saved per-media defaults. New titles reset those overrides.

Palette matching prioritizes command-name/alias prefixes; `/fi` narrows to
Filters instead of matching incidental letters throughout descriptions. Fuzzy
matching remains a fallback when no prefix matches. Disabled explanations appear
only for the focused row. The palette replaces other footer hints while open.
Startup rails follow the current playback cycle and never delay transitions to
make a stage visible. Waiting for the first frame is buffering; recovery history
remains available after playback resumes.

### Palette title previews and pointer motion

The local JUMP TO section stays a global navigation surface; its selected title
shows its actual media kind and provider. Tall terminals reserve three fixed
preview rows before selection, so hover cannot move its own target. Compact
terminals show the same identity in the section header without growing the
palette. Keyboard selection and pointer hover feed the same highlighted index;
hover never opens a title. Enter or a click on the selected title activates it.

SGR mouse tracking requests all-motion reports (1003) as well as press/release,
and disables each mode when detaching. Only changes of hovered target notify
preview consumers; motion within one target does not schedule a state update.
Terminals without mouse support retain keyboard navigation.
