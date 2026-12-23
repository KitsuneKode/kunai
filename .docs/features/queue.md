---
status: current
lastReviewed: "2026-12-23T07:38:27Z"
---

# Up Next

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Kunai treats **Up Next** as runtime watch intent, not a durable taste artifact. Some internal modules and storage tables still use `queue` because they predate the product vocabulary lock, but user-facing copy should say Up Next.

Up Next is checkpointed to SQLite, so a crash or a normal quit does not lose it. A queue used in the last 14 days is simply there again on the next start (`continueLastQueue` in `apps/cli/src/domain/queue/restore-queue-session.ts`). An older one stays on offer in Up Next as "Bring back the last N titles".

## One order rule

**What you started keeps going, then Up Next.** A series plays on to its end and the queue waits for it, unless a row was put in front on purpose ("Play next", or dragged above the series).

The screen shows this instead of explaining it: the series on screen is a row of its own, standing where its next episode plays, with the headings "Next", "After <title>" and "Then". `upNextItems` in `apps/cli/src/app-shell/lists/up-next-model.ts` builds that order from the same priority the planner uses, so the list and the player cannot disagree. Moving the series row, or anything past it, is how you change it.

## Rules

- Up Next recovery never autoplays
- Up Next recovery never silently replaces current playback
- a queue that comes back never starts anything; Enter or the end of an episode does
- a queue is put back only when this run has none of its own
- Up Next items store title identity and provider hints, not stream URLs
- streams are resolved late when playback or download actually needs them

## Placement

Shared media actions support:

- queue next
- queue after current series
- queue at end
- add to Up Next

These actions can be offered from notifications, history, recommendations, search, playlists, and post-playback surfaces without each surface inventing playback-order policy.

The current shell exposes:

- `/up-next`: the order, and everything you can do to it. `/queue` is an alias
- every list of titles (history, saved, playlists, downloads, calendar, notifications): "Play next" and "Add to Up Next" under `→`, or a right click
- search, trending and recommendation rows: `/playlist-add`
- post-playback recommendation rail: `1`, `2`, or `3` **plays** that pick immediately
  (`post-play-view.ts` → `{ type: "recommendation" }`). The shifted variants `!`, `@`, `#`
  open that pick's action menu, which is where adding to Up Next lives
  (`{ type: "recommendation-actions" }`)
- post-playback recommendation actions: `i` opens details/download actions; download requires confirmation before provider resolution

In Up Next, Enter plays a row now, `Shift+↑`/`Shift+↓` or a mouse drag moves it, `Del` removes it and `Ctrl+Z` undoes the last change. The buttons under the list shuffle, save the order as a playlist, and clear it (which asks once). An empty queue offers the last one, or your watchlist.

## Ordering and claims

An in-flight claim says it is starting. That does not prove the player began.
The queue records a row as played only after confirmed playback startup; that
record means the intent was consumed, not that the video finished, and the row
leaves the list. Current playback must come from the player lifecycle, never
from the first unplayed row or a VLC handoff return code.

Explicit reordering does not disable placement actions. Queue next precedes
lower-priority pending rows; after-current-series precedes end placement. Equal
priorities retain insertion order, and existing rows retain their relative order.
An insertion and its position normalization share one SQLite transaction, so a
failed reorder leaves neither a new row nor partially changed positions.

A start that fails before playback (no working source, the player did not
open, a failed handoff) rolls the row back to pending and records
`lastFailure`. The row then says it did not start and why, and Enter tries
again. A cancellation is the user's own
choice and is not flagged. Starting the row again hides the old reason.

Only pending rows can be selected by `peekNext()`. An in-flight row still counts
as outstanding watch intent for badges, shutdown, and crash recovery; it becomes
pending again on rollback. These rules apply to both anime and TMDB targets and
to every caller of the shared queue service.

## Restore API

Recoverable Up Next sessions are restored into the current session through the queue service. This moves only pending items, closes the old queue session, puts the row you were on first, and leaves playback untouched until the user chooses a play action.

Startup records the owner PID, hostname and process-start identity. The recovery
policy in `apps/cli/src/domain/queue/queue-owner-recovery.ts` retains verified live
siblings and foreign-host owners. A dead local process or a mismatched start
identity can make its pending queue recoverable. An unavailable identity probe
does not prove abandonment; legacy live PIDs remain conservative, while anonymous
or dead legacy owners need an hour of inactivity. The native probe budget is shared
across candidates, and each distinct PID is probed at most once per startup.

Every automatic recovery UPDATE compares the owner fields and last activity that
were observed. A concurrent owner replacement or activity refresh defeats that
write. Restoring also claims a recoverable session inside the transaction, so a
second restore cannot move its rows again. Neither startup nor restore starts a
player. Deterministic policy and SQLite tests cover these decisions; the Linux
integration check additionally uses the real process-start lookup. Windows and
macOS native ownership behavior still requires their platform qualification.
