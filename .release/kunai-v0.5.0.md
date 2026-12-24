# Kunai 0.5.0

Released 2026-12-24

Kunai has a new look, starts faster and plays from more sources.

Artwork fills the screen, everything answers to the mouse as well as the keyboard, and VLC now does nearly everything mpv does. Sources are repaired without a new version, downloads continue where they stopped, and Kanna the pink fox walks about while you choose. Everything that changed is below.

When nothing plays, one screen says why with the best next step selected, and artwork stays put while a title loads.

The install command now works on a Mac without Homebrew's OpenSSL and on a Windows PC without Git. The installers check the release signature themselves when OpenSSL 3 is missing. The install and troubleshooting guides are shorter and in plain words.

New episode notices arrive again for anime and for shows you follow but have not started, a new season gets one of its own, and the calendar lists every show you watch or follow.

Start faster and use less memory in the compiled binary.
Add AniZone as an anime source and try the movie and series sources that answer best first.
Keep the search line, pop-ups and keys working on small terminals.
Keep YouTube subtitles on between videos and explain when a video is unavailable.
Retry downloads after a dropped connection, and report a failed settings save instead of overwriting the file.

Anime, series, films and videos each have their own color across the app, and the three sections are tabs you can click on the home screen.

`kunai doctor` now says whether Kunai can play, tries your catalogs and first few sources, and shows only the fixes for your system. The full install report moved to `kunai doctor --all`.

Watch a trailer inside the title's page in Kitty and Ghostty. Settings has a switch that opens trailers in the player window instead.

The episode and season lists show the title, stills and what each episode is about; Tab changes season, Space marks an episode watched, and every letter finds.

Films and shows with many languages or qualities start sooner. Movy and Rivestream no longer check the same stream twice before playing.

Pictures stay put in Kitty and Ghostty while a window is resized, and are sent to the terminal once instead of on every size, page and key.

Redesign the terminal interface around full-screen artwork. Typing anywhere starts a search, and `/` opens every command.
Add Sumi Sakura, a neutral dark theme, and make it the default. Ember Dusk is still in `/theme`, and a theme you chose is kept.
Playback has its own screens: which source is being asked, a remote with the time left, a countdown you can start or stop, and what to watch after.
Kunai no longer hangs on "finding stream" when your chosen source is missing from this version. It says so, and `p` picks another.
There is no setup to finish any more. `/setup` shows what this computer has.
The usage question is asked once, when you quit, and shows the whole message.

Up Next is on the home screen with every title in it, Ctrl+N adds the title you are looking at, and W shows the list while you watch.

Finishing a film or series gets its own moment, with picks that say why they are there and leave out what you have already watched.

Three more sources: PunkFlix and Kaizoku Films for films and series, and Kaizoku for anime.

PirateXPlay is a new anime source with Hindi, Tamil and Telugu audio next to Japanese and English.

Press `?` in the player for its keys, an ignored resume prompt now resumes, and messages in the player use plain words.

If Kunai ever closes because of an error, it now says so in plain words, keeps the details in a private file and gives you a link to report it.

Downloads continue from where they stopped after a pause, a crash or a lost connection, and wait for your connection to come back instead of failing.

The terminal tab is named after what is playing, and shows its progress and that of downloads in terminals that can.

Stop the next episode with Esc the moment you press it, and right click a title for its page.

Kanna, the pink fox, now walks about on screen in Kitty and Ghostty: click her to pet her, type /kanna to call her over, and /pet to hide her.

Every page now shares one layout, and every message says what happened and what to do next in plain words. The command list opens on the commands that work where you are. The source list marks the one in use. A TMDB key typed into Settings is enough to connect your account, with no restart. `/welcome` plays the opening film again whenever you like.

Picks say why they are there, change every day, leave out what you have watched, and take one key to save or turn down.

`/sources` shows every source as a paper lantern that lights when it plays. Try one or all of them there, and switch to the one you like. Kanna looks around while they are tried and brings the news.

Z sets a sleep timer: when it runs out the sound fades, playback stops, and your place is kept. Turn the sound up while it fades to keep watching.

Search, trending, schedules and posters keep working on networks that block TMDB or AniList by name.

The installer says less, and offers to open Kunai when it is done

It names the folder it installed to and the one command you need, and pressing Enter
starts Kunai in the same window. It never asks with `--yes`, in CI or into a file.

Up Next is still there after a restart, and playlists can be played, shuffled and continued.

macOS, Windows and Linux ARM get the fast-starting build that only Linux x64 had. Kunai opens sooner there and uses much less memory.

Up Next has one clear rule: a series you started keeps going before the queue, and an episode you queued is followed by the rest of the queue.

VLC does nearly everything mpv does: switch source, quality, audio and subtitles while watching, use your saved languages, and move to another source when a stream dies. You can choose it in Settings.

The playing screen is now a remote: Space pauses, the arrows jump and change the volume, `[` and `]` change the speed, and a click on the timeline goes there. It works with mpv and VLC.

Press Ctrl+G, type /home or click Home to go back to the first screen from anywhere.

See an update as it downloads, in `/update` and in `kunai upgrade`, and leave the page while it carries on. `/update` can now install a new version when updates are not automatic, and `/new` lists what the newest version added, each one Enter away.

Show the title you are watching in Discord's member list, with the poster and Kanna on its corner. The progress bar now stops when you pause.

Search forgives typos, opens pasted TMDB, IMDb, AniList, MyAnimeList, YouTube and Kunai links, lists recent searches with ↑, keeps your words when you change lane, and always offers a next step when nothing matches.

The first start opens with a short film and its own music, then asks what you watch and which colors you like. Any key skips it, and `/welcome` plays it again. Petting Kanna makes her purr, and a finished download plays one note. Settings has a switch for all sounds.

History, Up Next, playlists, saved titles, downloads and notifications share one screen with artwork, the same keys and mouse, and undo for everything you remove.

Show wide artwork beside the text in Windows Terminal, WezTerm, iTerm2, Konsole and VS Code, on every page, and draw sharper pictures in terminals that only have text.

Notifications are grouped by title, never repeat, go away once you have watched the episode, and can show on your desktop if you turn that on.

A series now shows all its episodes on its page, colored by rating, with the ones you watched set apart. Press ↓ or click to pick one, and it plays.

The calendar opens on today with the titles you follow first, plays what is out, and says in plain words when the rest arrives.

Sources, servers, quality, audio and subtitles are one list with tabs, and Esc closes it at once.

Start films and series with Movy, and add Cineruv and ModiPlay behind it.
Retire FileSuN, whose operator asks apps to stay away, and three sources that no longer play: VidBolt, AnimeOnsen and AnimeParadise.
Find more anime on every source by also searching a show's other names.
Look up source addresses faster when one lookup server is slow.

Sources get fixed without a new version. When a site changes, Kunai downloads the repaired, signed sources by itself and uses them right away. `kunai providers rollback` undoes an update, and Settings can turn this off.

VLC does more of what mpv does.

- Kunai now writes in VLC's window: an offer to skip an intro that will not skip by itself (Enter), an offer to start over after resuming (Backspace), and its notices.
- `n` and `p` in VLC's window play the next and previous episode. They used to start the same episode again.
- YouTube plays in VLC, with yt-dlp.
- A stream that sends nothing is given up after 15 seconds, as in mpv.
- `kunai doctor` says when VLC is missing the plugin that draws subtitles or the one that decodes most videos.

Say what each screen, setting, command and error means in plain words.
Call the sites Kunai plays from "sources" everywhere, and use the same names for films, favorites, the queue and the schedule on every screen.
Tell people what to press when a search finds nothing or a video stops.

The Linux binary is another 17 MB smaller and opens faster the first time after a reboot. Kunai now leaves out the parts of its runtime it never uses.

Buttons, key hints and rows now light up under the pointer, so you can see what a click will press.

Kunai starts faster and downloads smaller. The search line appears sooner because clean-up work now waits until the first screen is up, and the Linux binary is about 10 MB smaller.

The quality you choose in Settings now also applies to streams that carry every quality at once, so 1080p starts sooner than 4K.

Buttons are readable in terminals with 16 colors, and a window that is too small says which side to stretch.

Subtitles picked in Kunai now load in VLC whatever language VLC is set to.

Stop using MoanaTV, which sends other apps a notice instead of the film.
Try the next source when one sends a clip under 30 seconds in place of a title, and leave your history alone.

Making a Kitty window narrower no longer leaves scrambled rows behind, and Ctrl+L redraws every page.

When the first sources are slow to answer, a backup starts sooner, so fewer titles make you wait.

The terminal no longer repaints when a playback update changes nothing, which saves battery while you watch.

Closing the terminal window is no longer treated as a crash, so it leaves no crash report behind.

The home picture appears with the first screen and is brighter. A search with one misspelled word finds the title you meant. The next episode starts after 5 seconds instead of 3, and a title you already saved is no longer removed when you choose to save it.

Respect mpv’s configured HTTP backend during ordinary playback and omit unused
FFmpeg reconnect hints on curl-default builds. Keep addon files on FFmpeg when
curl support is detected so the redirect limit applies. Filter credentials from
mpv capability probes using the same rules as playback.

Stopping a video no longer closes Kunai when mpv shuts down a moment earlier than expected.

Make installation more reliable on Linux and macOS.

### Fixes

- Installing two versions at once can no longer discard an in-progress transaction while checking for abandoned downloads.
- Retrying an interrupted installation cleans up abandoned temporary records and tolerates concurrent removal of the empty transaction directory.
- The Linux installer recognizes musl when `ldd --version` prints its identity and exits with an error.

A notice about the next season no longer comes for a sequel you already started or muted, and season finales are no longer missed when you follow many shows.

`/stats` counts days, streaks and hours in your own time zone instead of UTC. Anime from every anime source counts as anime, and a day you watched shows in the year even if you finished nothing. Each day has the color of what you watched most, and each title's bar the color of its kind.

Keep the published source status up to date again, so the docs show which sources work today.

Send each picture once in terminals without Kitty graphics, so posters no longer blink when text beside them changes.

Offer Korean audio and subtitles in setup, settings and shell completions.
Show named dubs separately in Tracks and keep each language paired with its own source labels.
Keep the current resolution when switching languages if a matching stream is available.
Prefer a marked original audio track over a default dub in mpv and show measured
resolve times on healthy provider rows.

Switch to a waiting provider after a full attempt timeout. Keep trying alternatives
when two providers share one unreachable DNS host or a provider cancels itself.

Use YouTube's available audio languages when choosing a track, preserve explicit
format choices, and recognize portrait video and 4K labels when applying quality limits.

"Original" audio plays the language a film or series was made in. A Spanish series no longer starts in English because its source lists English first.

Show "Auto-skip in 3s" on the skip button when an intro will be skipped for you, and stop putting quotation marks around its label.

If mpv has to reconnect while you are paused, it stays paused.

When a network drops a connection before it opens, Kunai connects again at once instead of giving up on the source.

A YouTube video that VLC cannot open plays in mpv when you have it.

Artwork behind the text is smooth. Drawn lines no longer have jagged edges.

Fix first-run permission checks in `kunai doctor`.

### Fixes

- A new profile can start inside nested folders that do not exist yet. Doctor checks the nearest existing directory without writing files and reports paths blocked by regular files.

Stay on the finished episode when you dismiss the countdown or choose to stop after it.

Title pages and results agree on episode counts, a finished season no longer says airing, and YouTube shows channel, length and age in plain words.

Pictures from the page underneath no longer appear on top of History and other lists in Sixel terminals, and terminals with 16 colors show the wide artwork.

VLC remembers the right place after you rewind, an episode counts as finished when Kunai skips its credits, and pressing Stop in VLC returns you to Kunai.

While something loads, Kunai lists every source it is asking and which ones don't have it. A title nobody has is reported sooner, and "Buffering" goes away as soon as the picture moves again.

Move to another source when a stream freezes for good, for example after a seek or a reload that never finishes, and keep your place. Waking the computer no longer counts as a frozen stream.

Remove shared TMDB credentials from release builds. Catalog browsing uses keyless mirrors by default. For direct lookups or to connect a TMDB account, add your own key in Settings → Accounts. Existing sessions stay on disk while the key is missing.

The title menu is named after the title and lists only what you can do right now, and problems on the home screen are said in plain words.

An episode picked from Up Next now plays right away instead of asking where to start.

Source fixes can reach installed copies of Kunai between releases, with a second address when the first is blocked.

Changing episodes no longer waits again and again for a subtitle track that mpv stopped answering for.

Remove picture and subtitle files left in the temp folder when a terminal was closed or Kunai stopped early.

When a source fails, Kunai now tries the backups in the order that worked best across twelve films and series and twelve anime.

Answer an anime search from the next source when the first one is slow, instead of waiting for it to give up.

The failed screen says what happened: no stream was found, and which sources were asked. If your system has no install command for the player, Kunai links to its download page.

Try a failed download again when its waiting time is over, without needing another download to start.
