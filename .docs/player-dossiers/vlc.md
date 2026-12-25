---
status: current
lastReviewed: "2026-12-24T18:26:00Z"
---

# Player: VLC (desktop)

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

How `--player vlc` works on desktop, and the measurements it rests on. Code:
`apps/cli/src/infra/player/vlc/` (`vlc-launch.ts`, `vlc-status.ts`,
`vlc-page.ts`, `vlc-prompts.ts`, `vlc-menu.ts`, `vlc-player-service.ts`); capabilities `VLC_CAPABILITIES` in
`apps/cli/src/domain/playback/player-capabilities.ts`.

## Model

One VLC process per playback, in the user's own interface; in autoplay-chain
mode one process per chain (below). Kunai adds VLC's
Lua HTTP interface bound to `127.0.0.1` on a free port, polls
`/requests/status.json` every 500 ms, and folds each status into the same
`PlayerStatsState` mpv feeds (`applyVlcStatus`). The watchdog, the output
gate (`playback-output-gate.ts`), trusted progress, the premature-EOF guard and
`finalizePlaybackResult` run unchanged, and `observation: "managed"` routes it
through the same session runner as mpv (startup stall, `video-not-decoding`
recovery, history, presence).

## Same window, next episode

Every launch uses `--play-and-stop`, so a file that stopped and a window the
user closed are two different events. With `playbackMode: "autoplay-chain"` the
next `play()` sends `pl_empty` and then `in_play` with that file's own options
(`buildVlcInPlayQuery`, `vlcItemOptions`); in every other mode Kunai closes the
window when the file ends. A reused window keeps the process number and takes
the next cycle, as mpv's persistent session does. A file ends on the first
`stopped` status after it opened; one that never opens is given `OPEN_GRACE_MS`
(right after `in_play` the status can still describe the previous file) and then
ends as `error`. `stopCurrentFile` (Kunai's next, previous, recover) sends
`pl_stop` and keeps the window; `releasePersistentSession` (post-play, exit, a
new title) closes it. A window the user closes between episodes is noticed and
replaced by a fresh launch. End-of-file is judged from the last status that
still described the file, because VLC's final `stopped` status has no length
left.

## Seeks

VLC never reports one. `isVlcSeek` compares two polls: a step back, or a leap
ahead that the time and the speed between them cannot explain, is a seek, and is
fed to the stats and the watchdog as mpv's `seeking` would be. A leap into the
last 5% stays untrusted, because a broken file ends that way. Where Kunai itself
sends VLC (a skip) counts as reached at once: a skip to the end stops VLC before
the next poll.

## A stream that dies

VLC reports `stopped` within about a second when the server refuses it, exactly
as it does for its Stop button. For a remote stream Kunai then asks the server
(`streamAnswers`, the playback preflight): refused means a dead stream and the
normal recovery, answered or no answer in time means the user pressed Stop. A
closed window is always the user's choice.

## Tracks

Source, quality and audio picks restart the file, as in mpv. A picked or late
subtitle goes through `SubtitleFiles`, then `addsubtitle` with the local path
and `subtitle_track` with the new stream's number. The saved languages become
`:audio-language` and `:sub-language`; subtitles off is `:no-spu`.

## YouTube

VLC cannot run yt-dlp, so Kunai asks it for the addresses first
(`findYoutubeMediaAddresses`, with the format and options mpv would get). Above
360p YouTube keeps the sound apart: that address goes in `:input-slave`. When
yt-dlp gives no address, mpv plays the video if it is installed.

## Auto-skip

`vlc-auto-skip.ts` decides with mpv's functions (`playback-skip.ts`,
`playbackSkipConfig`): inside an enabled recap, intro or credits segment it
counts down from three on the picture ("Skip intro in 3 s"), then seeks once to
the end and emits `segment-skipped`. The count follows the picture's position,
so it waits while paused; a part shorter than six seconds skips halfway. A
backward seek re-arms segments still ahead. Credits skip whenever auto-skip is on, as
mpv's player passes `autoNextEnabled: true`. The control implements
`skipCurrentSegment` (the skip key, whatever the toggles), `updateTiming`
(late timing), `updateAutoSkipEnabled` and `getTimingSnapshot`. Next-episode
prefetch fires at mpv's credits-aware trigger
(`resolveNearEofPrefetchTriggerSeconds`).

## Prompts and keys in VLC's window

VLC's web interface runs Lua, so Kunai serves its own `requests/status.json`
(`--http-src`, `vlc-page.ts`). It is VLC's page plus two things: `say`, `ms` and
`at` write text on the picture (`vlc.osd.message`), and `kunaikey` reports the
last key pressed in the window, once (`key-pressed` on libvlc). Every request can
carry the key, so all of them go through one function.

`vlc-prompts.ts` decides what to say: "Skip intro? Press Enter" for a part that
will not skip by itself, "Resumed at 18:32. Backspace starts over", and Kunai's
notices (`showOsdMessage`). `n` and `p` ask Kunai for the next and previous
episode. VLC's own `n` and `p` start the same file again, so they are unset; its
toolbar buttons still do that.

`?` opens Kunai's menu (`vlc-menu.ts`), and a number picks from it. Letters
would also trigger VLC's own action for that letter; the number keys and `?` are
free in VLC 3. VLC reports `?` with its Shift flag (`0x02000000`). The menu lists
only what the file has, closes after ten seconds, and closes when another message
is written, since both share one place on the picture. Links go through the same
`copyShareLinkForContext` as mpv's.

A poll runs every 500 ms, so a key takes up to that long. Text needs VLC's
freetype plugin, which Arch packages apart: `missingVlcPlugin` finds it missing,
and `kunai doctor` says so.

## Measured (VLC 3.0.24, Linux, generated media, 2026-11-25)

| Question                                            | Finding                                                                                                                                                                                  |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decode evidence                                     | `stats.displayedpictures` rises once pictures reach the output; `decodedvideo` alone is not enough (`--codec=dummy` decodes, displays nothing)                                           |
| Healthy clip                                        | pictures displayed before `time` > 0                                                                                                                                                     |
| No H.264 decoder (Arch without `vlc-plugin-ffmpeg`) | video stream listed, audio plays, `displayedpictures` stays 0 → `video-not-decoding`                                                                                                     |
| `--vout=dummy`                                      | still counts displayed pictures once a decoder exists; fine for headless tests                                                                                                           |
| Corrupt video packets                               | VLC conceals and shows pictures (~1.5 s); not a failure for VLC                                                                                                                          |
| Video packets all dropped (TS)                      | no video stream listed → audio-only to VLC                                                                                                                                               |
| Clock                                               | `time` is whole seconds; `position × length` is sub-second                                                                                                                               |
| Password                                            | in a session copy of the user's `vlcrc` passed with `--config` (0600, private temp dir); the last `http-password` wins, so a user's own is overridden; never in argv                     |
| Commands                                            | `pl_pause`, `pl_play`, `seek&val=`, `pl_stop`, `in_play&input=` work                                                                                                                     |
| Fractional seek                                     | `seek&val=4.5` lands on a whole second; Kunai rounds the target itself (`vlcSeekTarget`)                                                                                                 |
| `--play-and-stop`                                   | at the end of a file VLC stays open and reports `stopped` with `length` and `position` 0; `pl_stop` does the same mid-file                                                               |
| `in_play` options                                   | `&option=:meta-title=…`, `:start-time=`, `:sub-file=` apply to that item and do not carry into the next one; a `file://` URI plays a local path                                          |
| Start, title                                        | `:start-time=` and `--start-time`; `:meta-title=`                                                                                                                                        |
| Request shape                                       | `:http-referrer=` and `:http-user-agent=` reach the server; Origin and cookies cannot be set → streams with headers go through the loopback stream gateway                               |
| Subtitles                                           | HTTP: `:input-slave=<url>` (not `:sub-file`); local: `:sub-file=`, or `addsubtitle` with a path mid-play. A global `--sub-file` carries into the next `in_play` item — keep it per input |
| Seek reply                                          | the reply to `seek` already carries the asked position; HLS may land on an earlier keyframe                                                                                              |
| Seek to the end                                     | `stopped` within 300 ms                                                                                                                                                                  |
| Server gone (HLS)                                   | `stopped` within about 1 s of the next request                                                                                                                                           |
| `pl_previous` after `in_play`                       | plays the previous file again; `pl_empty` before `in_play` prevents it                                                                                                                   |
| `addsubtitle`                                       | loads a local path without showing it; HTTP is ignored. `subtitle_track&val=N` shows it, N from `Stream N` of type Subtitle, `-1` hides                                                  |
| `:audio-language`, `:sub-language`                  | work per item, two or three letter codes; without them no embedded subtitle shows and the first audio plays                                                                              |
| `vlc.osd.message` in a page                         | draws on the picture (seen on screen); a second one in the same channel replaces it                                                                                                      |
| `key-pressed`                                       | Enter 13, Backspace 8, letters as ASCII; keeps its value until set back to 0, which triggers nothing                                                                                     |
| `:input-slave` with two addresses                   | one option, joined with `#`                                                                                                                                                              |
| Volume                                              | 256 to 128 confirmed with ALSA's `null` device; `--aout=dummy` always reports 0                                                                                                          |
| `:no-spu`                                           | hides every subtitle; a later `subtitle_track` still works                                                                                                                               |
| Arch packages                                       | `vlc` alone has no H.264 decoder, no subtitle text and no TS demuxer; `vlc-plugins-all` has all of them                                                                                  |

## Pinned launch flags

`--no-loop --no-repeat --no-random` (the file must end), `--play-and-stop` and
`--no-video-title-show`. Not on macOS: `--no-one-instance` and
`--no-playlist-enqueue` (a user's single-instance setting would hand the URL to
another VLC and exit), and `--no-qt-privacy-ask`. VLC for macOS has none of the
three, and VLC closes at once on an option it does not know.

## End reasons

VLC exits 0 for a finished file and a closed window alike. Within 3 s of the end
→ `eof` (through the premature-EOF guard); a Kunai or user stop → `quit`; VLC
exiting without ever opening the input → `error`.

## Not used

Flatpak VLC: its private `/tmp` cannot see the session config.

## Tested where

`vlc-player-native.test.ts` plays through real VLC wherever it is installed.
`.github/workflows/vlc-player.yml` runs it on macOS and Windows when this code
changes, and weekly. That job has no window, so its keys and text are checked by
hand.
