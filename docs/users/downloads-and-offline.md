---
title: "Download a film or episode"
searchTitle: "Download films and episodes in Kunai to watch offline"
description: "Save films and episodes, track a download, find finished videos in your library and fix a download that failed."
status: beta
---

Kunai separates the download queue from the offline library.

## Queue Versus Library

- `/downloads` is for active, failed, queued, and retryable jobs.
- `/library` and `/offline` are for completed local media that can be played.
- `--offline` starts Kunai directly in the completed offline library.
- `--zen --offline` starts in the same local shelf with minimal chrome for quick local playback.

This split keeps "is my download running?" separate from "what can I watch locally?" The offline shelf exists for planes, trains, and providers having a bad afternoon.

## Enabling Downloads

Run:

```sh
kunai --setup
```

The setup flow checks optional tools and lets you enable downloads. `yt-dlp` is required for download processing. `ffprobe` is optional and helps validate completed artifacts. Local artwork sidecars are best-effort and never decide whether a completed video is playable.

## Playing Offline

Use:

```sh
kunai --offline
kunai --zen --offline
```

Or from inside Kunai:

```text
/library
/offline
```

Completed local playback writes history through the same history shape as online playback.

Offline titles are grouped by series/movie name so a shelf does not become a flat pile of files.
Inside a title group you can play a completed item, reveal the folder, re-download an item,
repair missing local files, or delete a whole local title after confirmation.

## Launch download mode

`kunai --download` is a **process flag**, not the same as `/downloads` in the shell:

```sh
kunai --download -S "Dune"
kunai --download -i 438631 -t movie
```

This resolves a title at launch, runs the download flow, and exits without opening the interactive shell queue UI. You need `-S` or `-i` bootstrap.

Inside a normal session:

- `/downloads`: queue overlay (queued, running, failed jobs)
- `/download` during playback: queue the current item for offline

## How Titles Are Labeled

Kunai names a download the way the content is actually shaped, everywhere it appears:
the queue, the offline library, notifications, the mpv window title, and the file on disk:

- **Movies** are title-level downloads and read as a quiet `Movie`. A movie never shows a
  made-up `S01E01`.
- **Series** read as `SxxExx`.
- **Anime** read as `Exx`, and only show a season when the season is genuinely meaningful.
- **Videos** (YouTube and similar) keep their own identity rather than borrowing series labels.

Older movie downloads that were saved with a placeholder season 1 / episode 1 keep working
and are re-labeled on sight; nothing is rewritten or migrated on disk.

## Resume after quit

Quitting Kunai **pauses** in-flight download jobs (not cancel). On the next launch they
are immediately eligible and auto-resume. Disk-space pauses stay paused until the
retry time elapses. A job left `running` after a crash is reclaimed only after its
heartbeat lease expires, so a second Kunai process that still owns the job is not
stolen. Completed files in `/library` are unaffected.

A paused or interrupted download continues from what it already has, as long as
the source still offers the same file. If the source sends a different one, Kunai
starts that download again. When your computer loses its connection, the
download waits and goes on by itself.

## Safety Rules

- Kunai does not silently delete completed artifacts.
- Cleanup candidates are surfaced explicitly.
- Re-download uses the saved download intent when available.
- Opening the offline library uses local SQLite/filesystem facts and must not trigger provider calls.
- Artifact validation records local size and duration when available, which makes offline rows easier to inspect.
- Delete actions ask for confirmation before removing a whole offline title.
- Network handoff stays explicit: if the local shelf is exhausted, Kunai points you toward online search instead of silently switching modes.

## Persistent offline mode

`offlineMode` in config keeps the shell in a local-only posture until you turn it off. This is separate from the `--offline` launch flag. Network status appears in the shell header as `● offline`; mode changes are never silent.

While offline, Browse promotes downloaded titles and local history instead of online discovery rows. Search matches the local library and history and labels catalog search as needing a connection. Online-only palette commands such as `/trending` remain visible but disabled with `needs a connection`. Calendar replays the newest cached schedule when one exists, or explains that no cached schedule is available. Failed downloads wait for reconnection instead of offering a retry that cannot succeed; when connectivity returns, normal retry and queue processing resume.

Use `/watch-online` when you want to return from offline posture to online shell flows.

## Download quality

`defaultDownloadQuality` sets the shared quality floor for new jobs. See [Change settings](/docs/users/customization).

## Share links for downloads

`kunai://download?...` uses the same query params as play links but queues a download instead. See [Share a link](/docs/users/share-links).

More detail is in [Report a problem](/docs/users/diagnostics-and-reporting) and the [Command reference](/docs/users/cli-reference#download-modes-do-not-confuse).
Continue Watching behavior is covered in [Continue watching](/docs/users/continue-watching-and-new-episodes).
