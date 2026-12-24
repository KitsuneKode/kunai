---
status: current
lastReviewed: "2026-12-24T11:00:00Z"
---

# Kunai — Terminal Design System (Sakura)

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Use this doc when changing terminal styling, color, tokens, layout primitives, or interaction presentation. It is the design contract; source code is the implementation truth. Keep it lightweight — enough to preserve coherence, not so strict it blocks better UI.

Visual reference prototypes live in [`.reference/design/cli/kunai-sakura.html`](../.reference/design/cli/kunai-sakura.html) (feel tour) and [`.reference/design/cli/kunai-sakura-systems.html`](../.reference/design/cli/kunai-sakura-systems.html) (onboarding, calendar, library, queue). The rollout is tracked in [`.plans/sakura-rollout.md`](../.plans/sakura-rollout.md).

## Source of Truth

- `packages/design/src/tokens.ts` owns shared token values (sRGB hex, tuned from an oklch source). It is also the **Ember Dusk palette** — the brand-canonical theme.
- `packages/design/src/themes.ts` + `palettes/` own the user-selectable theme registry: every palette fills the same semantic roles, and `setDesignTheme(name)` rewrites the live `tokens` box in place so the next Ink frame repaints without a restart.
- `apps/cli/src/app-shell/shell-theme.ts` adapts tokens into the `palette` consumed by Ink surfaces, plus `statusColor`, `contentTintColor`, `heatColor`. `palette` entries are getters — never hold a color at module scope.

Do not duplicate raw hex anywhere else. New code references semantic palette names.

## User-selectable themes

Users pick a theme in **Settings › General**, set `"theme"` in `config.json`, or override per run with `KUNAI_THEME`. Themes only recolor surfaces — the rules below (THE ONE RULE, semantic roles) hold in every palette, so a theme is a palette swap, not a design fork.

- Selection comes from `KitsuneConfig.theme` (`@kunai/config`); the registry in `@kunai/design` is the validator, unknown names fall back to `sumi-sakura`.
- `sumi-sakura` is the terminal translation of the website's Sumi & Sakura skin: neutral ink-stone surfaces, paper-white text, the same sakura accent, and no plum cast. It is still a palette swap, not a separate layout or typography system.
- Degradation is palette-aware: Ember Dusk keeps its curated 256/16 fallback table; other themes quantize to nearest xterm-256 / ANSI name so a themed accent never leaks brand rose onto a degraded terminal.
- Adding a token in `tokens.ts` makes every palette that lacks it a compile error — `ThemePalette` derives from `TokenName`.

## The Theme: Sakura

A dusk-plum surface with a two-note color chord:

- **Rose** — everything you act on: focus, selection, brand, in-progress.
- **Mint** — everything ready or done: available, complete, healthy. Rose's complement.

A vivid **alarm red** is held back for real, actionable errors — deliberately brighter and more saturated than the soft rose so an error never reads as "just part of the theme". A single plum is reserved for the series-complete milestone and nothing else.

## THE ONE RULE

**One color, one meaning.** A color never means two things, and nothing is colored for its own sake.

| Color                                               | Means                                                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Rose (`accent`)                                     | What Enter does, the text cursor, letters that matched, Kanna                                                   |
| Orchid, teal, gold, leaf (`contentTintColor(kind)`) | Anime, series, film, video: the kind word, and what belongs to that title (row marker, progress, tab, timeline) |
| Mint (`ok`)                                         | Done: watched, downloaded, playing as it should                                                                 |
| Blue (`info`)                                       | New: out now, a new episode                                                                                     |
| Amber (`warn`), red (`dangerText`)                  | Needs a look, failed                                                                                            |

Titles win by _weight_ (bright + bold), not by hue. Source, audio language, episode codes, and recency are muted text. The kind word always stands next to its color, so nobody has to tell colors apart. `kind-colors.test.ts` holds the four kinds to 4.5:1 on the page and on the selected row in every theme.

## Semantic Tokens

Prefer these names in all new code:

```ts
// surfaces (dusk plum, faintly rose-tinted)
tokens.bg  tokens.surface  tokens.surfaceElevated  tokens.surfaceActive  tokens.raised
tokens.line  tokens.lineSoft  tokens.lineStrong  tokens.scrim

// accent — rose, two-step for depth
tokens.accent       // focus · selection · brand · in-progress
tokens.accentDeep   // progress fill (gives bars body)
tokens.accentSoft   // hairline / whisper
tokens.accentFill   // pre-blended onto bg for selection / badge depth

// state
tokens.ok      tokens.okDim      // ready · complete · available (mint)
tokens.danger  tokens.dangerDim  // borders and art only; error text uses tokens.dangerText
tokens.milestone                 // series-complete glyph and fill; text uses tokens.milestoneText

// text ramp — carries ~80% of hierarchy
tokens.text  tokens.textDim  tokens.muted  tokens.dim  tokens.faint

// media-type hues
tokens.typeAnime  tokens.typeSeries  tokens.typeMovie  tokens.typeVideo
tokens.heatRamp   // rose, 5-step
```

Use the helpers, not raw tokens, where one exists:

- `statusColor(tone)` — `success → ok`, `warning → accentDeep`, `error → danger`, `info`/`neutral → muted`.
- `contentTintColor(kind)` — the hue of a title's kind. `strengthColor(step, tint)` — that hue in five strengths, for episode ratings and days watched.
- `heatColor(index)` — clamps into the rose ramp.

### Deprecated color-named tokens

`amber*`, `pink*`, `teal`/`cyan`, `info*`, `lavender*`, `green*`, `red*`, `yellow*`, `purple*`, `border*`, `gray` still resolve (aliased to the semantic values) so surfaces build during migration. **Do not introduce new uses.** Migrate call sites to the semantic name shown in the `tokens.ts` / `palette` comments and delete the alias when a family is fully migrated (tracked in `.plans/sakura-rollout.md`).

## Layout Primitives

```ts
sep(width?)  headerLine(title, sub?)  shortcuts(pairs)
progressBar(current, total, width?)  statusLine(items)  startSpinner(label)
box.tl box.tr box.bl box.br box.h box.v
```

Keep these composable; screen-specific policy lives in the caller.

### Shared shell components (Sakura rollout)

- **`StageTabs`** (`apps/cli/src/app-shell/stage/stage-parts.tsx`) — the one row of tabs: the open one is underlined, a narrow screen keeps it in view, and each tab takes a click.
- **`StageList`** (`apps/cli/src/app-shell/lists/stage-list.tsx`) — the one list for everything that is yours: calendar, history, Up Next, playlists, saved, downloads, notifications. Two-line rows, artwork behind, the title in focus and its actions beside the list where there is room, below it where there is not. A new list of titles is a `rowOf`, an `actionsOf` and an empty state, never a new layout.
- **`ShellFooter`** (`apps/cli/src/app-shell/shell-primitives.tsx`) — shared footer grammar. Callers pass only actions that work now: an empty list offers its next step, never a row action.
- **Calendar** — a `StageList` that opens on All: your titles out today first, then the rest of today, then the days after. What is not out yet says when in plain words.
- **Return loop copy** — shared strings in `return-loop-copy.ts` for what is new since the last visit on home.

F1 layout captures: `bun apps/cli/test/harness/capture-*.tsx` → `apps/cli/test/__captures__/*.txt` (see `render-capture.ts`).

## Shell UX Standard

Kunai feels like a calm, fast media command shell: content-first in normal use, diagnostic-rich only when asked.

- Put the title/active task in the strongest position; everything else supports that one job.
- One compact context strip per screen for stable state (provider, mode, episode, filters). Do not repeat the same fact in header, badges, detail lines, and footer.
- Selection: a left rule (`▌`) in the color of the title's kind, rose for anything that is not a title, on a `surfaceActive` band. Unselected rows are calm (no fill, two-space prefix).
- Progress: the kind of the title while in progress, `ok` when complete, `dangerText` when it failed. A countdown is rose.
- Badges only for active filters, warnings/errors, and actionable exceptional state. Never badge rendering state (poster loading/ready, selection preview).
- Missing data stays honest but quiet (dim placeholder) unless it blocks the task.
- Footer teaches live actions: prefer 3–4 shortcuts plus `[/] commands`; never duplicate footer instructions in companion panels.

## Surface Contracts (states every surface owns)

Loading · success · empty · error — see [.reference/design/cli/02-state-ux.md](../.reference/design/cli/02-state-ux.md). Failure/recovery surfaces (`playback did not start`, `stream stalled`, `no source`, `provider degraded`, diagnostics) are first-class, not afterthoughts — they are where a scraper app earns trust.

Width budget is owned by the page, not the terminal: `useStagePageSpace`
(`apps/cli/src/app-shell/stage/stage-page.tsx`) says how many columns and rows a page may
draw in, and `stageWindow` keeps the selected row inside them. A wide list shows the title in
focus and its actions beside it; a narrow one keeps the rows and moves the rest below. Cells
that are cut keep one column free before the next.
The title view replaces the results list instead of covering it, and drops cast, sources and artwork before the title or synopsis on short terminals. Tracks uses the same recovery grammar: one list under a row of tabs at every size, the playing choice is marked, and a failed choice carries a short reason.

### Failure motion

The playback failure panel (`ErrorShell` in `apps/cli/src/app-shell/root-status-shells.tsx`) draws what `apps/cli/src/app-shell/playback-failure-view.ts` decides: one plain headline, one line, the command that fixes it when there is one, and the best next step selected. What Kunai tried stays behind `d`. Nothing on it moves.

## Portability (degradation order)

The design must read on a plain terminal, not only Kitty + truecolor + 178×41.

- **Poster**: rendered image → letter/initials tile → hidden. Reserve the slot before load; metadata anchored below never jumps.
- **Color**: truecolor hex → 256-color → 16-color fallback. Token resolution owns this mapping (see rollout plan).
- **Width**: preview rail collapses before the primary list; on narrow/SSH/tmux keep brand · mode · status, the list/input, and `[/] commands`.
- **Text**: long romaji/CJK titles truncate cleanly; never reflow the layout. Account for CJK double-width when aligning columns.

## Accessibility

Color is always paired with a glyph or word (`✓ complete`, `✗ failed`, `● ready`), so state survives color-blindness and 16-color terminals. Light (`paper-sakura`), website-neutral dark (`sumi-sakura`), and high-contrast (`high-contrast-dark`, `high-contrast-light`) themes live in `packages/design/src/palettes/` with WCAG 2.1 and APCA contrast helpers in `packages/design/src/contrast.ts`.

Plain / screen-reader mode (`apps/cli/src/app-shell/plain-mode.ts`, activated by `--plain`, `KUNAI_PLAIN=1`, or `config.plainMode`) removes animations, box-drawing borders, decorative glyphs, companion art, and posters; stacks two-column views linearly; and announces selection, focus, active tabs, switches, progress, and state in explicit words. `shouldSuppressRedraw()` skips forced screen clears. `plainTimerAllowed("decorative" | "functional")` stops decorative timers and leaves search, resize, and persistence timers running. An empty field uses `plainPlaceholder()` so an example title is not spoken as typed text. Glyphs and layout follow a settings change on the next frame. The screen buffer and mouse reporting are sampled at launch and change on the next launch. Every animated surface is gated on `reducedMotionEnabled()` (`apps/cli/src/app-shell/motion-policy.ts`) and guarded by `apps/cli/test/unit/app-shell/motion-policy-coverage.test.tsx`. Decorative timers are guarded by `apps/cli/test/unit/app-shell/plain-mode-quietness.test.tsx`. `NO_COLOR` follows no-color.org (`isNoColorEnv` in `packages/design/src/color-resolution.ts`: empty string is treated as unset).

## Migration Note

If future web/desktop surfaces consume this identity, keep the semantic layer intact: token naming, the one rule, spacing/box conventions, and fast-scan low-breakage behavior carry forward. See [.plans/sakura-rollout.md](../.plans/sakura-rollout.md) and [.plans/ink-migration.md](../.archive/plans/ink-migration.md).

### Pointer controls

Rows share a select-then-activate rule across browse, Library, Up Next, Tracks
and Settings. Tabs and section controls navigate directly. Wheel movement stops
at boundaries and never activates, claims or deletes an item. The command
palette removes pointer ownership from covered controls.

Tracks use semantic section/value identities, including subtitle grid cells;
narrow layouts preserve visible focus and follow its window. Settings share
activation and persistence with keyboard controls, preserve theme preview/escape
restoration, and block pointer changes while busy or editing text. Usage analytics
remains keystroke-gated: a click focuses the row and tells the user to press Enter.
Detailed behavior and verification boundaries live in
[features/pointer-controls.md](./features/pointer-controls.md).

## Watching controls

Keep focus, application and availability distinct: rose `accentFill` band and
leading rule for focus, green checkmark for applied choice, neutral text for other
choices. Do not repeat current/selected/available beside those glyphs. Show media
facts (resolution, audio and subtitles); keep CDN routes and full source failures
in diagnostics. A failed source can offer Retry without painting the whole list
red. Unknown capability or quality stays unknown; no synthetic signal bars.

At 72×24, setup keeps all choices and Back visible. Profile tabs show media names;
the active columns show the actual choice and one explanatory line. Footer rows
have zero row gap and concise labels. Playback has one set of immediate hints,
with the rest in commands/help. Keyboard navigation repaints immediately without
animation or artificial progress dwell time.
