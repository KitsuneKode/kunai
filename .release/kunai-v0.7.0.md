# Kunai 0.7.0

Released 2026-12-28

Use `kunai update` or `kunai upgrade` to get the latest release. Kunai shows progress while it checks, downloads and installs. Failed automatic checks retry after half an hour while Kunai is open.

iMovies is a new source for films and series, up to 4K when its own server has the title.

KOIanime is a new anime source: 1080p, Japanese and English sound in one stream, and styled subtitles.

Kunai marks filler and recap episodes of anime: in the episode lists, on the title's page, while you watch and on the phone page. Turn on "Skip filler episodes" or "Skip recap episodes" in the settings and Next, playing the next episode by itself and Continue watching go past them. `B` still plays a skipped one. On the phone page, the next episode now also starts by itself after one ends.

Watch together. Press `t` while something plays, or type `/together`, and send the link to your friends. Everyone plays their own copy, and play, pause, jumps and the next episode are shared. It uses the public Syncplay servers, so a friend with Syncplay can join too. `kunai --join` opens a link or a room from the terminal.

A title you watched before from another source keeps its name on the playing screen.

A shared link to an episode plays that episode, instead of asking where to start.

Sources find a stream sooner and fail less often. Kunai asks for packed pages, keeps connections open between requests, tries a second connection when the first goes quiet, and no longer waits for a source's slowest server. Video qualities also show up for sources where the list was missing.

Add Cyneva and Vumeto for films and TV, and AnimeLok and Anime Salt for anime. Automatic retries share a startup deadline across providers. Kunai checks video segments before accepting declared HLS streams and moves on sooner when a provider refuses playback. Existing custom orders and disabled sources stay in place.

Episodes start sooner. Resting on an episode, or on a series you are part way through, gets its stream ready, so pressing Enter continues that search instead of starting over.

New sources now arrive on their own, without updating Kunai. They join the list the next time you start it, and `kunai providers rollback` goes back to the sources you had before that update.

Films and series now start with iMovies and anime with Kaizoku. VidRock and HiAnime are next in line. Automatic retries favor sources that started more of the titles we tested. If you chose your own source or order, it stays as it is.

The phone page and Kunai for iPhone start more titles, and sooner. Kunai asks several sources at once and prefers a stream the phone's own player can open by itself.

YouTube does more, and says why when it can't:

- A video's own chapters show in mpv.
- The sponsor segments you choose in settings are skipped while you watch, in mpv and VLC.
- New settings: Audio only, for music and podcasts, and DeArrow titles, which swap clickbait titles for ones the community wrote.
- Videos dubbed into several languages start in the language they were made in.
- Searching for channels finds channels. Pasted links to channels, playlists and a moment in a video open where they should.
- HDR qualities are marked HDR, and a live stream that ended, a premiere that hasn't started or a protected video says so.

The phone page shows what is happening. It opens on the list from last time, draws a title as soon as you tap it, searches while you type, and lists the sources it is asking. When nothing plays, it says why and lets you copy a report. Films still in cinemas come last.

The phone page and Kunai for iPhone have tabs for Home, Search, My list and Settings. You can save titles, mark episodes as watched, browse by genre, watch trailers, and see the cast and similar titles. While something plays you can go to the next or previous episode, skip the intro, and change the subtitles, the audio, the source and the speed.

YouTube videos start faster by looking each video up once instead of twice:

- Kunai hands mpv and VLC the video and audio addresses from its first yt-dlp lookup, and falls back to yt-dlp playback silently if an address expires or your network changes.
- Resting on a YouTube result starts the lookup before you press Enter.
- When YouTube says it is getting too many requests, Kunai waits longer each time before it asks again.

Films, episodes and videos with autoplay on also open without waiting for their subtitles to download. The subtitles join as soon as they arrive.

Films hold up better when a source fails:

- A film that stops partway continues on another source from the same second, and Kunai tries more than one source before it gives up.
- Kunai tries sources that work today first. It uses what played on your computer, then its own daily check.
- A source that only offers links that already failed is skipped at once.

AnimeGG starts sooner, and finds episodes of series that go by another name on its site, such as Attack on Titan.

On a phone, a title's episodes load together with the rest of its page, and Kunai looks for the stream while you read, so Play starts sooner.

On a phone, when Kunai chose the source and its video has no picture after 15 seconds, it moves to another source instead of trying the same slow server once more. A source you picked yourself is still tried again.

When playback fails, Kunai tries a different provider before replaying a cached link from the same source. Anime retries also prefer a different video host when several catalogs share one. Manual picks still take priority.

Stremio addons play more streams and take one paste to add:

- Addon streams that redirect or use HLS playlists now play in both mpv and VLC through Kunai's local loopback relay, with private-network checks on every hop.
- Paste a `stremio://` link, home address, `/configure` page, or `manifest.json` URL in `kunai addons add` or Settings -> Sources. Kunai checks what the source offers in one line and asks before keeping it.
- Added, removed, and toggled sources take effect on the next video without a restart.
- Use `/add-source` from the command palette, or **Add a source** when no source has a film or episode.

A phone now picks a source by how fast it sends the video, and uses another server of the same source when the first one is too slow. When no source has a stream the phone can play, or the search takes long, you can use the web player from vidora.ac instead.
