---
title: Kunai CLI Keybindings
description: Screen-by-screen keybinding map for the Kunai terminal shell.
status: current
lastReviewed: "2026-12-29T00:00:00Z"
---

# Kunai CLI Keybindings

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

This page is the source map for shell shortcuts. It is intentionally screen-based:
the same physical key can mean different things only when the active surface is
visibly different.

## Principles

- `/` opens commands anywhere the current surface supports command entry.
- Stable command nouns are `/watchlist`, `/playlists`, `/up-next`, `/downloads`, `/provider`, `/follow`, `/unfollow`, and `/mute`.
- `/playlist` and `/pl` are compatibility aliases for `/playlists`; `/queue` is a compatibility alias for `/up-next`.
- `?` opens help on non-text playback and panel surfaces. In focused search or
  filter fields, use `/help` so `?` can still be typed normally.
- `Esc` closes the top overlay or picker first; in post-playback it returns to
  previous results.
- `Ctrl+C` is the hard global exit.
- Text inputs keep terminal editing behavior. Printable keys type text unless
  the surface explicitly has no focused input.
- Active playback keeps destructive actions explicit. Opening a picker never
  changes source, quality, provider, or episode until a row is confirmed.

- `Ctrl+G`, or a click on Home in the corner, goes home from any page. It stops
  a playing video and keeps your place in it.

## Text Editing

| Key                    | Action                        |
| ---------------------- | ----------------------------- |
| `Enter`                | Submit the field              |
| `Home` / `Ctrl+A`      | Move to start                 |
| `End` / `Ctrl+E`       | Move to end                   |
| `Ctrl+Left` / `Alt+B`  | Move back one word            |
| `Ctrl+Right` / `Alt+F` | Move forward one word         |
| `Ctrl+W`               | Delete previous word          |
| `Ctrl+U`               | Delete before cursor          |
| `Ctrl+K`               | Delete after cursor           |
| `Ctrl+Y`               | Yank killed text              |
| `Ctrl+L`               | Redraw / clear terminal noise |

## Browse And Search

Every letter types into the search box, so Browse has no single-letter shortcuts.
Saving, queueing, following, downloading and favouriting the title in focus are
`/` commands, and buttons on the title view.

| Key                 | Action                                                  |
| ------------------- | ------------------------------------------------------- |
| any letter          | Search                                                  |
| `Enter`             | Play the title in focus; search while typing            |
| `↑` `↓` `←` `→`     | Move on home; `↑` `↓` move in results                   |
| `→` or `Space`      | Details of the result in focus (`Space` on a home card) |
| `Tab` / `Shift+Tab` | Series & films, Anime, YouTube                          |
| `/`                 | Commands                                                |
| `Ctrl+F`            | Open filters (and narrow loaded results by typing)      |
| `Ctrl+D`            | Download the title in focus                             |
| `Ctrl+Z`            | Undo the last list, queue or follow change              |
| `Esc`               | Back one view; clear while typing                       |

Use `/sources` (or `/provider`) to see which sources play and to change source. From browse it opens the Sources page: arrows move between lanterns, `Space` tries the one in focus, `Tab` tries them all, `Enter` uses it until Kunai quits, and typing narrows the list. A switch does not rewrite the saved default; `/providers` holds the order, the on/off switches and source updates. While playing, the same command opens the sources panel at its Source tab instead. Opening the page never changes the source by itself. The way out (`Esc`) stays in the footer at every width.

`Ctrl+F` and `/filters` open the filter panel from home or results. In wide terminals (90+ columns) groups sit on the left and choices on the right; narrow terminals stack them into one column (`Enter` or `→` opens a group, `←` goes back). `Space` turns a choice on or off (for genres, a second `Space` rules it out and a third clears it), `Backspace` with no typed text clears the group in focus, `Ctrl+U` with no typed text clears all filters, `Ctrl+S` saves the ticked filters, `Enter` shows results, and `Esc` clears typed text first and then closes without changing anything. Typing finds choices across all groups (plus years, decades, and ranges such as `1994-1999`), and when opened over results the last row narrows the loaded rows; while typing, `Space` stays in the typed phrase, `↓` moves into the match list where `Space` toggles choices, and `Enter` picks the top match (or stays open with a notice when nothing matches). Active filters appear under the search box as plain words (`+N more` when narrow); `Backspace` in an empty box or a click removes a filter, and switching lanes with `Tab` drops filters the new lane cannot use with a short notice.

## Mouse in browse results

In a compatible terminal, the pointer selects the card or result under it and a
click plays it. A right click opens its page. Click the search field to resume typing. Scrolling
stops at the list boundaries; keyboard arrows still wrap. Covered results do
not accept clicks while an overlay or command palette owns focus. This does
not imply click support for every surface.

The calendar, history, Up Next, playlists, saved titles, downloads and
notifications are one list with one pointer model: pointing puts a row in focus,
a click selects, a second click is Enter, a right click opens the row's actions,
the wheel moves, and a drag reorders in Up Next and playlists. See
[features/pointer-controls.md](./features/pointer-controls.md).

`/guide` and every picker (season, episode, subtitle, provider,
recommendation) select on the first tap and run Enter on the second, through one
rule (`app-shell/mouse/row-tap.ts`). Termux delivers phone taps as clicks, so
this is the touch model too. The checklist (multi-select) is the one exception:
a tap toggles its row at once, because a check is undone by another tap and
nothing runs until confirm; its footer's confirm, all-in-view, toggle and back
are tappable too. Headings are never targets.

On `/categories` (aliases: `browse`, `genres`, `genre`, `category`), typing
filters the grid, arrows move between items, `Enter` runs the selected category
as a normal search, `Tab`/`Shift+Tab` switches lanes (`Series & films`, `Anime`,
`YouTube`), `Ctrl+R` opens a random category, `Del` removes a highlighted saved
filter (`Ctrl+Z` undoes it), and `Esc` clears typed text before going back.

Shared frame footers (including loading, playback and post-play) accept a left
press and release on the same stationary control. A held press shows `▾` and a
fill immediately; release, drag, resize or losing ownership clears it. Hover is
shown only if the terminal actually reports idle motion. Commands opens the
local palette; it does not send a playback command. Covered, locked and removed
controls cannot activate from an old rectangle.

Loading and failure footers expose `/provider` when the command exists. Clicking
it runs the same enabled command as typing `/provider` and Enter. While resolving
blocks provider changes, it opens the filtered palette with the existing disabled
reason instead. A failure offers `r` Recover only when a recovery handler exists.
Cancel uses the cancellable-resolve route; Stop uses the active-player route.

Every other footer chip that names one key (`r`, `enter`, `esc`, `Shift+F`,
`ctrl+a`) presses that key when clicked: `Footer` injects the keystroke through
`MouseSplitStdin.inject`, so it reaches the same `useInput` handlers a typed key
does and a click cannot disagree with the keyboard. Chips whose label reads as
destructive (stop, quit, delete, remove, cancel, clear, discard) and chips that
name a pair, a word or a typed command stay display-only. Action rows in
`ActionList`, post-play and the details sheet press their own letter
(`PressRow`); arrow-driven lists such as the download confirmation use
select-then-activate (`PickRow`). The details sheet scrolls with ↑/↓, PgUp/PgDn
or the wheel when it is taller than the panel. Setup renders its own footer and
never routes a click into analytics consent.

Set `KUNAI_NO_MOUSE=1` before launching to retain ordinary terminal mouse
behavior. Mouse tracking is disabled automatically for piped input/output and
`TERM=dumb`. Terminal selection shortcuts vary by emulator; use the opt-out
when its modifier gesture does not permit selecting or copying text.

## Full-Screen Pages

| Page                | Keys                                                                      |
| ------------------- | ------------------------------------------------------------------------- |
| A player is missing | `Enter` check now, `c` copy the command, `Esc` browse anyway              |
| `/setup`            | `Enter` check again, `↑` `↓` choose, `c` copy, `s` settings, `Esc` done   |
| Count this install? | `y` yes, `n` or `Esc` no. Every other key, `Enter` included, does nothing |

## Active Playback

These keys are available while `mpv` is active and the shell is supervising it.

| Key         | Action                                                                                                                                             |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`         | Stop playback and enter post-playback controls                                                                                                     |
| `Shift+S`   | Stop playback and return to search                                                                                                                 |
| `n`         | Next episode, starting from the beginning with mpv resume prompt when applicable                                                                   |
| `p`         | Previous episode, starting from the beginning with mpv resume prompt when applicable                                                               |
| Media keys  | Next/previous media keys do the same as `n` / `p` when they reach mpv (window focused, or macOS/Windows media keys); MPRIS desktop controls do not |
| `B`         | Play the first filler or recap episode Next goes past, when a skip setting is on                                                                   |
| `a`         | Pause/resume autoplay for the current chain                                                                                                        |
| `u`         | Pause/resume autoskip for the current title/session                                                                                                |
| `e`         | Open episode picker without changing episode until selection is confirmed                                                                          |
| `k`         | Open quality picker in the terminal (mpv itself may still use `v`)                                                                                 |
| `o`         | Open source picker without changing source until selection is confirmed                                                                            |
| `Shift+F`   | Try fallback provider when available (bare `f` is intentionally unbound)                                                                           |
| `l`         | Favourite / unfavourite the current title (not `f`, which sits beside `Shift+F`)                                                                   |
| `/provider` | Open the sources panel at its Source tab; nothing changes until a row is confirmed                                                                 |
| `Ctrl+R`    | Refresh / recover the current stream                                                                                                               |
| `s`         | Reload subtitles                                                                                                                                   |
| `b`         | Manually skip the currently offered timing segment                                                                                                 |
| `Space`     | Pause, or carry on                                                                                                                                 |
| `←` / `→`   | Back or forward 10 seconds; with `Shift`, one minute                                                                                               |
| `↑` / `↓`   | Louder or quieter                                                                                                                                  |
| `]` `[` `=` | Faster, slower, normal speed                                                                                                                       |
| `0` to `9`  | Jump to that tenth of the video                                                                                                                    |
| `w`         | Open Up Next                                                                                                                                       |
| `z`         | Sleep timer; the sound fades, then the video stops                                                                                                 |
| `t`         | Watch together: make, join or see a room                                                                                                           |
| `y`         | In a room: stay on this episode when the others go on, else leave the room                                                                         |
| `m`         | Open title control menu                                                                                                                            |
| `/memory`   | Toggle the temporary memory/health panel                                                                                                           |
| `x`         | Toggle stop-after-current when available                                                                                                           |

`Shift+S` is intentionally uppercase because lowercase `s` reloads subtitles
during active playback. Lowercase `g` is not used for this action because `g`
already opens settings in the playback loading/resolving shell.

Public docs consume a deliberately reduced subset via `publicShortcutMetadata()`
in `apps/cli/src/app-shell/keybindings.ts`. Prefer that generated table and in-app
`?` over copying chords into README.

### Between Episodes

While the next episode counts down:

| Key | Action                       |
| --- | ---------------------------- |
| `n` | Start it now                 |
| `q` | Stop here                    |
| `a` | Stop here, turn autoplay off |
| `B` | Play the skipped episode     |

After an episode, `B` does the same.

## Playback Loading And Resolving

| Key       | Action                                                           |
| --------- | ---------------------------------------------------------------- |
| `/`       | Open command palette                                             |
| `Shift+F` | Skip remaining retries and try fallback provider, when available |
| `l`       | Favourite / unfavourite the title being opened                   |
| `g`       | Settings                                                         |
| `h`       | History                                                          |
| `d`       | Diagnostics                                                      |
| `?`       | Help                                                             |
| `Esc`     | Cancel when the loading state is cancellable                     |

Fallback is `Shift+F` everywhere. A bare `f` is bound only while browsing (where
it toggles a favourite) and is deliberately unbound in the loading and player
scopes, so a slipped shift cannot turn "favourite this" into "switch provider
mid-session". `l` carries the favourite toggle on those screens instead.

What `Shift+F` actually does: it hops to the next compatible provider for the
rest of the session. It does not persist a per-title preference (that is what
confirming a row in `/provider` is for), does not erase the title's provider
health memory, and does not get offered during local file playback — a
downloaded episode has no provider chain to fall back through. Each press walks
forward through providers not yet tried this episode, skipping any marked
`down`, so repeated presses never ping-pong between the same two. The footer
shows the chord only when an untried, healthy candidate actually exists.

## Post-Playback

| Key             | Action                                                                               |
| --------------- | ------------------------------------------------------------------------------------ |
| `/`             | Open command palette                                                                 |
| `↑` / `k`       | Move selection up through the action list                                            |
| `↓` / `j`       | Move selection down through the action list                                          |
| `Enter`         | Run the highlighted action (or the first recommendation on series-complete)          |
| `n`             | Continue / next — resume, next episode, next season, or queued head per footer label |
| `r`             | Replay from start with mpv resume prompt available when applicable                   |
| `e`             | Episode picker                                                                       |
| `o`             | Source picker                                                                        |
| `Shift+F`       | Fallback provider                                                                    |
| `m`             | Title control menu                                                                   |
| `h`             | History                                                                              |
| `w`             | Watchlist (caught-up only)                                                           |
| `d`             | Diagnostics                                                                          |
| `1` / `2` / `3` | Play recommendation 1 / 2 / 3 when the rail is visible                               |
| `!` / `@` / `#` | Open action menu for recommendation 1 / 2 / 3 when the rail is visible               |
| `?`             | Help                                                                                 |
| `s`             | Fresh search                                                                         |
| `q`             | Quit                                                                                 |
| `Esc`           | Back to previous results                                                             |

## Pickers

Applies to episode, provider, stream, source, quality and settings choices.

| Key       | Action                                                                           |
| --------- | -------------------------------------------------------------------------------- |
| Type      | Filter rows                                                                      |
| `↑` / `↓` | Move selection                                                                   |
| `Enter`   | Confirm selected row                                                             |
| `Esc`     | Clear filter first; close picker if filter is already empty                      |
| `/`       | Command palette only when the picker router gives command ownership to the shell |

For download episode checklists specifically, `Space` toggles the highlighted
episode, `Ctrl+A` selects all visible episodes, and `Enter` queues the selected
set.

## Timing And Autoskip

| Segment                       | Source names                                                         | Automatic behavior                                                                                              |
| ----------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Recap                         | IntroDB `recap`; AniSkip `recap` if ever returned by a safe endpoint | Auto-skipped only when `skipRecap` is on and session autoskip is not paused                                     |
| Intro                         | IntroDB `intro`; AniSkip `op` / `mixed-op`                           | Auto-skipped only when `skipIntro` is on and session autoskip is not paused                                     |
| Credits / outro               | IntroDB `credits`; AniSkip `ed` / `mixed-ed`                         | Auto-skipped when `skipCredits` is on, or when autoplay needs credits-as-end, unless session autoskip is paused |
| Preview                       | IntroDB `preview`                                                    | Manual prompt only; never auto-skipped                                                                          |
| Prologue / epilogue / unknown | Any unsupported external label                                       | Ignored                                                                                                         |

AniSkip is anime-only and currently queried with `types=op&types=ed` because the
live API rejects mixed unsupported type requests. The mapper still refuses
unknown labels defensively.

`u` is a session-level override. It does not write config; it only suppresses
automatic segment skipping for the current title/session so you can watch intros
or outros without changing your permanent preferences. The mpv skip banner and
manual skip key can still offer finite known segments while autoskip is paused.

## Your lists

Calendar, history, Up Next, playlists, saved, downloads and notifications share
one set. Letters always type, so no action is a letter and a title starting with
any letter can be found at once.

| Key                   | Action                                                    |
| --------------------- | --------------------------------------------------------- |
| Letters               | Find a title in the list                                  |
| `↑` / `↓`             | Choose                                                    |
| `Enter`               | The first thing the row offers: play, resume, open, retry |
| `→` / `Space`         | Everything else it offers. `←` or `Esc` goes back         |
| `Tab` / `Shift+Tab`   | Next / previous tab                                       |
| `Shift+↑` / `Shift+↓` | Move it, in Up Next and playlists                         |
| `Del`                 | Remove it. Deleting a file asks once                      |
| `Ctrl+Z`              | Undo                                                      |
| `PgUp` / `PgDn`       | A page; `Home` / `End` for the ends                       |
| `Esc`                 | Clear what was typed, then close                          |

What `Enter` will do is always written out as the first action beside the row,
and `Shift+↑`/`Shift+↓` rest while something is typed, because a filtered list has no
order of its own.

## Stats

| Key                 | Action                                                                    |
| ------------------- | ------------------------------------------------------------------------- |
| `Tab` / `Shift+Tab` | Next / previous stats tab (Overview · Titles · Habits)                    |
| `r` / `Shift+R`     | Cycle range forward / back (All time · 7 days · 30 days)                  |
| `←` / `→`           | Cycle media type forward / back (All · Anime · Series · Movies · YouTube) |
| `1`–`3`             | Jump straight to a range                                                  |
| `s`                 | Copy a shareable summary                                                  |
| `e`                 | Export stats to a file                                                    |
| `q`                 | Back                                                                      |

## Outside The Ink Shell

`Ctrl+Shift+S` copies the share link during mpv playback. It is bound in the mpv
Lua bridge (`apps/cli/assets/mpv/kunai-bridge.lua`), not in `keybindings.ts`, so
it does not appear in the `?` overlay or any footer.

## Collision Notes

| Key | Collision risk                                          | Decision                                                    |
| --- | ------------------------------------------------------- | ----------------------------------------------------------- |
| `g` | Settings in playback loading/resolving                  | Do not use for return/search                                |
| `s` | Subtitles during active playback; search after playback | Keep contextual; use `Shift+S` for active return-to-search  |
| `r` | Recover during active playback; replay after playback   | Context is visible and acceptable                           |
| `f` | Fallback elsewhere                                      | Never bare: `Shift+F` in loading, player, and post-playback |
| `e` | Episode picker in playback surfaces                     | Same intent across surfaces                                 |

## mpv window

The `player` scope is the mpv window's key map too. `kunai-bridge.lua` binds
each help key to the same action — directly where it has a verb (`n`, `p`,
`b`, `k`, `o`, Ctrl+R, Alt+R), otherwise by sending `key:<binding id>`, which
the playback shell resolves through `resolvePlayerKeyRequest` exactly as a
terminal keypress. mpv-only keys (`c`, `Shift+A`, `Ctrl+Shift+S`) are help-only entries
in `mpv-window-keys.ts`. `mpv-bridge-keys.test.ts` fails if the two disagree
or if the bridge takes mpv's `v` again.

VLC's window has four keys (`vlc/vlc-page.ts`, `vlc/vlc-prompts.ts`): Enter skips
an offered part, Backspace starts over after a resume, `n` and `p` ask for the next
and previous episode. All other keys stay VLC's own.
