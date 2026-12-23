---
status: current
lastReviewed: "2026-12-23T14:10:05Z"
---

# Notifications

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Kunai notifications are local notices for new episodes, finished and failed downloads, source trouble, and updates.

They are not diagnostics. Diagnostics explain technical evidence; notifications are user-facing actions.

## Rules

- notifications never store raw stream URLs, provider headers, cookies, or tokens
- notifications use media identity and provider hints only
- opening the inbox must not stop, replace, or steal active playback
- provider availability sync is experimental and off by default
- muted titles suppress new episode notifications
- a dismissed notice never comes back; a newer episode of the same title still can
- a notice settles by itself once it has nothing left to say: the episode was
  watched, or the update is installed or replaced by a newer one
  (`apps/cli/src/services/notifications/settle-notices.ts`, run when the list opens)
- desktop notices are off until asked for

## New episodes

`apps/cli/src/services/release-reconciliation/` asks the catalogs about every
title you watch or follow, when home opens and every 30 minutes while the app
stays open. Power saver turns it off.

- a title is asked about again 15 minutes after its next episode airs, and at
  least once a day. One with nothing new for 60 days waits a week
- one title that fails, or that the catalog has no dates for, waits on its own
- an episode is news only when it aired after you last watched. For a title you
  follow and have not started, that is since you followed it
- the next season is news once, when it starts after you finished the last one
- AniList gives exact times. TMDB gives days, which count as over at midnight
  local time

## Inbox

Use:

```sh
/notifications
/inbox
/alerts
```

The list is safe to open during playback. There is one row per title and kind, however many episodes it covers ("3 episodes are out"), and what is new since the last visit stands above what was already seen (`groupNotices` in `apps/cli/src/app-shell/lists/notifications-model.ts`). A notice counts as read once the list has shown it, so the count on home clears by looking.

- `Enter` does the one thing the notice is about: play the episode, try the
  download again, update, choose another source
- `→`, space or a right click shows the rest, including "Mute this title"
- `Del` dismisses the row and everything grouped in it; `Ctrl+Z` brings it back
- a queue from last time is not a notice: it is simply in Up Next again
- a download-failed notice's Retry requeues the failed job itself (its
  `downloadJobId`), with that job's source, profile and output — the same
  `DownloadService.retry` Downloads uses, never a fresh download of the
  notice's numbers. A notice from before job ids were stored retries only when
  exactly one failed job matches its episode, and otherwise says to open
  Downloads. A refused or no-longer-failed retry is reported and the notice
  stays. Anime failures are stored per absolute episode.
- a download or retry-download action counts as done only when at least one
  job was admitted: a refused enqueue (missing yt-dlp, downloads disabled, a
  failed write) returns `unsupported` with its reason, so the list shows that
  reason and keeps the notice instead of saying it is downloading (`DownloadAdmission` in `MediaActionRouter.ts`)

### Play now

`Enter` on a new episode carries on with that title: the episode after your last
one, so three new episodes start with the first you have not seen. A title you
never watched plays the episode the notice names (`playExactly` in
`apps/cli/src/app-shell/lists/launch-from-list.ts`). The label says which one
before you press it. Anime notices carry `absoluteEpisode`; series notices carry
`season`/`episode`. While something plays, that stops with its place kept and
the pick takes over, without asking. A finished download plays its file, so it
works offline.

New episode notices persist media identity and provider hints, including
`contentType`, `externalIds`, and `absoluteEpisode` for anime, so the stored row
replays the same launch the signal described. Nothing stores stream URLs,
headers, cookies, or tokens.

## On the desktop

`desktopNotifications` is off by default. It is turned on and off in Settings, or
from the notifications list itself, where the system can show them. While Kunai
is open, one desktop notice goes out per batch and kind ("4 new episodes"), and
downloads wait until the last one is done
(`apps/cli/src/services/notifications/desktop-notices.ts`). Kunai runs nothing in
the background after it closes.
