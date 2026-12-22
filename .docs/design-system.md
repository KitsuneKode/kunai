---
status: current
lastReviewed: "2026-11-30T18:44:43Z"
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

Users pick a theme in **Settings › General**, set `"theme"` in `config.json`, or override per run with `KUNAI_THEME`. Themes only recolor surfaces — the rules below (THE ONE RULE, semantic roles, Stats-only type hues) hold in every palette, so a theme is a palette swap, not a design fork.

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

**Color encodes state or focus — never identity.**

Titles win by _weight_ (bright + bold), not by hue. Provider, audio language, episode codes, and recency are muted text. A list never goes rainbow.

The single exception: **media-type hue** (anime / series / movie) is allowed **only on the Stats surface**, where "type" is literally the data being charted (`contentTintColor`, the paint-mix heatmap). Everywhere else, type is a muted label or glyph.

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

// media-type hues — STATS SURFACE ONLY
tokens.typeAnime  tokens.typeSeries  tokens.typeMovie  tokens.typeMixed
tokens.heatRamp   // rose, 5-step
```

Use the helpers, not raw tokens, where one exists:

- `statusColor(tone)` — `success → ok`, `warning → accentDeep`, `error → danger`, `info`/`neutral → muted`.
- `contentTintColor(kind)` — type hue; **Stats only**.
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

- **`ClaudeTabRow`** (`apps/cli/src/app-shell/primitives/ClaudeTabRow.tsx`) — tier-1 tabs with `accentFill` active pill; used on History, Calendar type filters, and Stats. Prefer over ad-hoc tab text.
- **`MediaListShell`** — list + `PreviewRail` two-pane layout; collapses rail on narrow terminals. Browse, Calendar, History, Discover, and Library queue rows should compose through it. The rail threshold is 120 terminal columns; below that the list owns the width.
- **`ShellFooter` / `ContextStrip`** (`apps/cli/src/app-shell/shell-primitives.tsx`) — shared state and footer grammar. Footer callers pass only live actions; selection-dependent actions go through `emptySafeFooterActions` so empty queue, history, inbox, and tracks surfaces keep navigation/recovery keys but never advertise dead row actions.
- **`ListRow` / `SectionGroup` / `ResumeCard`** — History makeover list rhythm (title · ep · status · recency) with resume card under selection.
- **Calendar (locked)** — visual authority: [`.reference/design/cli/kunai-sakura-calendar-locked.html`](../.reference/design/cli/kunai-sakura-calendar-locked.html). Shipped shape: `ClaudeTabRow` type tabs + horizontal day strip + unified schedule rows (`calendar-ui.tsx`). Calendar is always scoped to one selected date (today or the first available date); it is not an all-days or week view.
- **Discover** — hybrid list + preview rail per [`.reference/design/cli/surfaces/recommendations-viewer.md`](../.reference/design/cli/surfaces/recommendations-viewer.md); section header + **emphasized reason line** (`discover-reason.ts`) in the list, reason echoed in the rail note.
- **Return loop copy** — shared strings in `return-loop-copy.ts` for browse idle “Unwatched releases”, calendar empty tail, history new-episodes section “Ready for you now”, and post-play caught-up calendar action.

F1 layout captures: `bun apps/cli/test/harness/capture-*.tsx` → `apps/cli/test/__captures__/*.txt` (see `render-capture.ts`).

## Shell UX Standard

Kunai feels like a calm, fast media command shell: content-first in normal use, diagnostic-rich only when asked.

- Put the title/active task in the strongest position; everything else supports that one job.
- One compact context strip per screen for stable state (provider, mode, episode, filters). Do not repeat the same fact in header, badges, detail lines, and footer.
- Selection: a rose left rule (`▌`) + `accentFill` band. Unselected rows are calm (no fill, two-space prefix).
- Progress: `accentDeep → accent` fill while in-progress; settles to `ok` on complete, `danger` on failure — so color alone reads state.
- Badges only for active filters, warnings/errors, and actionable exceptional state. Never badge rendering state (poster loading/ready, selection preview).
- Missing data stays honest but quiet (dim placeholder) unless it blocks the task.
- Footer teaches live actions: prefer 3–4 shortcuts plus `[/] commands`; never duplicate footer instructions in companion panels.

## Surface Contracts (states every surface owns)

Loading · success · empty · error — see [.reference/design/cli/02-state-ux.md](../.reference/design/cli/02-state-ux.md). Failure/recovery surfaces (`playback did not start`, `stream stalled`, `no source`, `provider degraded`, diagnostics) are first-class, not afterthoughts — they are where a scraper app earns trust.

Width budget is owned by the container, not the terminal. Setup subtracts
`ROOT_HORIZONTAL_PADDING` on both sides before sizing its frame and content.
Its committed captures include the padded parent; rendering setup by itself
would miss wrapped dividers in the real app. Inside a root overlay
`OverlayLayoutProvider.contentColumns` is authoritative, because the frame consumes the
difference. Narrow list surfaces stay full-width and actionable and drop their companion rail
first; a wide surface adds one constrained rail driven by the settled selection, never by the raw
cursor. Truncated cells always keep a one-column gutter before the next column.
Details is a framed overlay rather than a second search screen: while it is open the browse query chrome is hidden, the sheet owns scrolling content, and browse owns one shared footer. Below the poster threshold the sheet drops decorative media before truncating title or synopsis. Tracks uses the same recovery grammar: current values stay readable, failed alternatives carry a concise reason, and narrow terminals collapse the section pane into a tab strip instead of overwriting rows.

### Failure motion

The playback failure panel (`ErrorShell` in `apps/cli/src/app-shell/root-status-shells.tsx`) uses static row content in [`apps/cli/src/app-shell/playback-error-rows.ts`](../apps/cli/src/app-shell/playback-error-rows.ts) at an explicit terminal-derived width so recovery actions stay stable and never reflow across terminal sizes.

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
