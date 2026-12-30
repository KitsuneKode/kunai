# @kitsunekode/kunai

## 0.8.0

### Minor Changes

- [#1010](https://github.com/KitsuneKode/kunai/pull/1010) [`4f7956f`](https://github.com/KitsuneKode/kunai/commit/4f7956fd106608a5e4baeb6067f7d7d5d82f3e7b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Find subtitles without an API key, from Tracks or automatically once you turn it on in Settings. A subtitle that finishes downloading later leaves your newer track selection in place.

- [#1010](https://github.com/KitsuneKode/kunai/pull/1010) [`4f7956f`](https://github.com/KitsuneKode/kunai/commit/4f7956fd106608a5e4baeb6067f7d7d5d82f3e7b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The phone app has simpler Home, search, title and settings screens, and a new player with playback controls on the picture.

  Switching from Series or Movies to All keeps your other filters. Larger text fits the player controls, and slow title lookups and library exports time out.

### Patch Changes

- [#1010](https://github.com/KitsuneKode/kunai/pull/1010) [`4f7956f`](https://github.com/KitsuneKode/kunai/commit/4f7956fd106608a5e4baeb6067f7d7d5d82f3e7b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - When nothing plays, you can report it from that screen, and your audio choice is remembered.

- [#1010](https://github.com/KitsuneKode/kunai/pull/1010) [`4f7956f`](https://github.com/KitsuneKode/kunai/commit/4f7956fd106608a5e4baeb6067f7d7d5d82f3e7b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Films and shows start sooner, busy sources are skipped, and Aniclover is a new anime source.

- [#1010](https://github.com/KitsuneKode/kunai/pull/1010) [`e7163c2`](https://github.com/KitsuneKode/kunai/commit/e7163c2bd6ff8ac848b321db1edc542315e121e9) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Anime episode lists are back when your first source cannot list them, One Piece included.

- Anime searches try alternate names and players when the first match fails. Film and TV sources skip short previews and can recover from a dropped connection.

- [#1010](https://github.com/KitsuneKode/kunai/pull/1010) [`4f7956f`](https://github.com/KitsuneKode/kunai/commit/4f7956fd106608a5e4baeb6067f7d7d5d82f3e7b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Plain .ts videos keep their picture when they start from the beginning.

- [#1010](https://github.com/KitsuneKode/kunai/pull/1010) [`89283f6`](https://github.com/KitsuneKode/kunai/commit/89283f60499c9665e0ec479a242ec0ccc299f257) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Paste links into search, enter non-English folder names in Settings and retry downloads after freeing disk space. Narrow terminals show all three browsing tabs and shorter help labels.

## 0.7.2

### Patch Changes

- [#1009](https://github.com/KitsuneKode/kunai/pull/1009) [`115d10c`](https://github.com/KitsuneKode/kunai/commit/115d10c5bfc2e70022294eb758b83eb9b241f7d9) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Choose Series, Movies or Anime before or after typing a search. A TV search checks the TV catalog even when movie matches fill the first page.

  Turn the phone sideways to watch in the full window. Fit keeps the whole picture, and Fill crops the edges. The Quality button shows the current resolution and lets you switch when the stream offers multiple sizes.

- [#1012](https://github.com/KitsuneKode/kunai/pull/1012) Browse YouTube channels and playlists without losing your search. Press Ctrl+Y on a video to open its channel when available. Ctrl+N adds or removes the selected video from Queue.

  Kunai tells you when a background update is ready to restart. The next regular launch shows the running version and a shortcut to `/new`. Opening `--setup` leaves that notice for later.

  Fast and Balanced try backup sources sooner. Long sessions check for signed source fixes every six hours when enabled. Diagnostics distinguish a startup timeout from a failed provider.

## 0.7.1

### Patch Changes

- [#1004](https://github.com/KitsuneKode/kunai/pull/1004) [`c79af9a`](https://github.com/KitsuneKode/kunai/commit/c79af9ab443c9557855a2bd3b132b74c44e3fb42) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Press Ctrl+N to add or remove the selected title from Queue. On larger terminals Ctrl+E expands a short queue when the search field is empty. Update settings now show their current state.

  The phone player can turn sideways and switch compatible soundtracks. The iPhone app reads saved titles locally, waits for Scriptable to acknowledge library changes and retries pending writes when it reconnects.

  The phone tries independent sources sooner and starts on the first verified fast mirror for the same audio and subtitle version. If the sources time out, Kunai says so. AnimeGG also checks an alternate catalog name when the first name returns no results.

  Downloads share a limited number of parallel requests and fail if a required video fragment is missing. Password-protected Syncplay rooms require an encrypted connection.

## 0.7.0

### Minor Changes

- Use `kunai update` or `kunai upgrade` to get the latest release. Kunai shows progress while it checks, downloads and installs. Failed automatic checks retry after half an hour while Kunai is open.

- [#988](https://github.com/KitsuneKode/kunai/pull/988) [`8d4351f`](https://github.com/KitsuneKode/kunai/commit/8d4351f34390806231ced12734d91c8ffc856554) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - iMovies is a new source for films and series, up to 4K when its own server has the title.

- [#988](https://github.com/KitsuneKode/kunai/pull/988) [`9ea0fdc`](https://github.com/KitsuneKode/kunai/commit/9ea0fdc8ba2f35772f141735b58cd1bde9b1e532) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - KOIanime is a new anime source: 1080p, Japanese and English sound in one stream, and styled subtitles.

- [#990](https://github.com/KitsuneKode/kunai/pull/990) [`7f152c9`](https://github.com/KitsuneKode/kunai/commit/7f152c9eaf54fa5dfebc19d603949c3c1acfc85b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Kunai marks filler and recap episodes of anime: in the episode lists, on the title's page, while you watch and on the phone page. Turn on "Skip filler episodes" or "Skip recap episodes" in the settings and Next, playing the next episode by itself and Continue watching go past them. `B` still plays a skipped one. On the phone page, the next episode now also starts by itself after one ends.

- [#989](https://github.com/KitsuneKode/kunai/pull/989) [`224aaf7`](https://github.com/KitsuneKode/kunai/commit/224aaf771d9608ca5cd7e9a9ee20b6fa62c1bfc1) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Watch together. Press `t` while something plays, or type `/together`, and send the link to your friends. Everyone plays their own copy, and play, pause, jumps and the next episode are shared. It uses the public Syncplay servers, so a friend with Syncplay can join too. `kunai --join` opens a link or a room from the terminal.

  A title you watched before from another source keeps its name on the playing screen.

  A shared link to an episode plays that episode, instead of asking where to start.

- [#994](https://github.com/KitsuneKode/kunai/pull/994) [`ad841e3`](https://github.com/KitsuneKode/kunai/commit/ad841e3d29778f432b247fd563aaf434a27abee9) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Sources find a stream sooner and fail less often. Kunai asks for packed pages, keeps connections open between requests, tries a second connection when the first goes quiet, and no longer waits for a source's slowest server. Video qualities also show up for sources where the list was missing.

- [#998](https://github.com/KitsuneKode/kunai/pull/998) [`93cf7d2`](https://github.com/KitsuneKode/kunai/commit/93cf7d2e8f2863010ba48bc5d243e331d8d327e2) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Add Cyneva and Vumeto for films and TV, and AnimeLok and Anime Salt for anime. Automatic retries share a startup deadline across providers. Kunai checks video segments before accepting declared HLS streams and moves on sooner when a provider refuses playback. Existing custom orders and disabled sources stay in place.

- [#995](https://github.com/KitsuneKode/kunai/pull/995) [`ca93eb6`](https://github.com/KitsuneKode/kunai/commit/ca93eb609565f3376dbcc510fd40719c7399b864) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Episodes start sooner. Resting on an episode, or on a series you are part way through, gets its stream ready, so pressing Enter continues that search instead of starting over.

- [#987](https://github.com/KitsuneKode/kunai/pull/987) [`5baf792`](https://github.com/KitsuneKode/kunai/commit/5baf792cd45a60971ec32366aae14510fb68992b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - New sources now arrive on their own, without updating Kunai. They join the list the next time you start it, and `kunai providers rollback` goes back to the sources you had before that update.

- [#996](https://github.com/KitsuneKode/kunai/pull/996) [`173b551`](https://github.com/KitsuneKode/kunai/commit/173b551a07dbd89c0a406e06b438f1cdeb0a7f60) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Films and series now start with iMovies and anime with Kaizoku. VidRock and HiAnime are next in line. Automatic retries favor sources that started more of the titles we tested. If you chose your own source or order, it stays as it is.

- [#979](https://github.com/KitsuneKode/kunai/pull/979) [`b1001db`](https://github.com/KitsuneKode/kunai/commit/b1001dbf0d7ba65a061be8b13ef841d9dcb94f7d) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The phone page and Kunai for iPhone start more titles, and sooner. Kunai asks several sources at once and prefers a stream the phone's own player can open by itself.

- [#985](https://github.com/KitsuneKode/kunai/pull/985) [`f176860`](https://github.com/KitsuneKode/kunai/commit/f17686029a1af31a315daf7890b863f944fc8f61) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - YouTube does more, and says why when it can't:

  - A video's own chapters show in mpv.
  - The sponsor segments you choose in settings are skipped while you watch, in mpv and VLC.
  - New settings: Audio only, for music and podcasts, and DeArrow titles, which swap clickbait titles for ones the community wrote.
  - Videos dubbed into several languages start in the language they were made in.
  - Searching for channels finds channels. Pasted links to channels, playlists and a moment in a video open where they should.
  - HDR qualities are marked HDR, and a live stream that ended, a premiere that hasn't started or a protected video says so.

- [#982](https://github.com/KitsuneKode/kunai/pull/982) [`952daa3`](https://github.com/KitsuneKode/kunai/commit/952daa3e8f2288235701fae8325a8037e2d5cbaf) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The phone page shows what is happening. It opens on the list from last time, draws a title as soon as you tap it, searches while you type, and lists the sources it is asking. When nothing plays, it says why and lets you copy a report. Films still in cinemas come last.

- [#984](https://github.com/KitsuneKode/kunai/pull/984) [`6e81641`](https://github.com/KitsuneKode/kunai/commit/6e816415a67768b957900d3a23f931c8b0e3a88e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The phone page and Kunai for iPhone have tabs for Home, Search, My list and Settings. You can save titles, mark episodes as watched, browse by genre, watch trailers, and see the cast and similar titles. While something plays you can go to the next or previous episode, skip the intro, and change the subtitles, the audio, the source and the speed.

### Patch Changes

- [#991](https://github.com/KitsuneKode/kunai/pull/991) [`ec1cbd4`](https://github.com/KitsuneKode/kunai/commit/ec1cbd4ba0b951dab4f8bc94abf31fc3bb8e43b7) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - YouTube videos start faster by looking each video up once instead of twice:

  - Kunai hands mpv and VLC the video and audio addresses from its first yt-dlp lookup, and falls back to yt-dlp playback silently if an address expires or your network changes.
  - Resting on a YouTube result starts the lookup before you press Enter.
  - When YouTube says it is getting too many requests, Kunai waits longer each time before it asks again.

  Films, episodes and videos with autoplay on also open without waiting for their subtitles to download. The subtitles join as soon as they arrive.

- [#986](https://github.com/KitsuneKode/kunai/pull/986) [`c934f19`](https://github.com/KitsuneKode/kunai/commit/c934f1958eb28ceacd9f2a234f026897201b0a9e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Films hold up better when a source fails:

  - A film that stops partway continues on another source from the same second, and Kunai tries more than one source before it gives up.
  - Kunai tries sources that work today first. It uses what played on your computer, then its own daily check.
  - A source that only offers links that already failed is skipped at once.

- [#983](https://github.com/KitsuneKode/kunai/pull/983) [`682819e`](https://github.com/KitsuneKode/kunai/commit/682819e5ab04af652fa671ca0cc0484aaa269283) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - AnimeGG starts sooner, and finds episodes of series that go by another name on its site, such as Attack on Titan.

- [#992](https://github.com/KitsuneKode/kunai/pull/992) [`156747f`](https://github.com/KitsuneKode/kunai/commit/156747f4772b08f0922150ca683cfeed7dc25f3a) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - On a phone, a title's episodes load together with the rest of its page, and Kunai looks for the stream while you read, so Play starts sooner.

- [#997](https://github.com/KitsuneKode/kunai/pull/997) [`c35b329`](https://github.com/KitsuneKode/kunai/commit/c35b32944361b30bc4763494a3fd11713319d7a6) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - On a phone, when Kunai chose the source and its video has no picture after 15 seconds, it moves to another source instead of trying the same slow server once more. A source you picked yourself is still tried again.

- [#1000](https://github.com/KitsuneKode/kunai/pull/1000) [`cab9812`](https://github.com/KitsuneKode/kunai/commit/cab9812a243247b1847c115fe35c3801ff5c1cde) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - When playback fails, Kunai tries a different provider before replaying a cached link from the same source. Anime retries also prefer a different video host when several catalogs share one. Manual picks still take priority.

- [#993](https://github.com/KitsuneKode/kunai/pull/993) [`0fc5a74`](https://github.com/KitsuneKode/kunai/commit/0fc5a7403fbc00fa971872af7d4b8f1182816de4) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Stremio addons play more streams and take one paste to add:

  - Addon streams that redirect or use HLS playlists now play in both mpv and VLC through Kunai's local loopback relay, with private-network checks on every hop.
  - Paste a `stremio://` link, home address, `/configure` page, or `manifest.json` URL in `kunai addons add` or Settings -> Sources. Kunai checks what the source offers in one line and asks before keeping it.
  - Added, removed, and toggled sources take effect on the next video without a restart.
  - Use `/add-source` from the command palette, or **Add a source** when no source has a film or episode.

- [#995](https://github.com/KitsuneKode/kunai/pull/995) [`e8bcb16`](https://github.com/KitsuneKode/kunai/commit/e8bcb16c1cd781da439b4783ab97c82ebe66ea7c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - A phone now picks a source by how fast it sends the video, and uses another server of the same source when the first one is too slow. When no source has a stream the phone can play, or the search takes long, you can use the web player from vidora.ac instead.

## 0.6.0

### Minor Changes

- [#967](https://github.com/KitsuneKode/kunai/pull/967) [`a7c2b5a`](https://github.com/KitsuneKode/kunai/commit/a7c2b5a6efe797e14d059f2e840de60b3322975a) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Kunai now plays on your phone, and VLC works on a Mac.

  Open Kunai on a phone over your Wi-Fi, or put it on an iPhone by itself from kunai.kitsunekode.in/phone. VLC has Kunai's own menu, and updates download only what changed.

- [#961](https://github.com/KitsuneKode/kunai/pull/961) [`dccfdbb`](https://github.com/KitsuneKode/kunai/commit/dccfdbbad75bf0c672b864b6564980db86a118f8) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Press `?` in VLC for Kunai's menu: copy a link to this moment, pick another source, quality or episode, switch between sub and dub, reload, or turn automatic skipping off. An automatic skip now counts down from three on the picture first, as it does in mpv.

- [#964](https://github.com/KitsuneKode/kunai/pull/964) [`cc01d62`](https://github.com/KitsuneKode/kunai/commit/cc01d620265e679f98e5ab84399d24ae60a26401) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The phone page now plays in Firefox and other browsers that cannot open these streams by themselves.

- [#960](https://github.com/KitsuneKode/kunai/pull/960) [`2ec05e9`](https://github.com/KitsuneKode/kunai/commit/2ec05e9902fd8b7547f5638f9549b0122cd2c0fb) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - `kunai serve --wifi` opens Kunai in the browser of an iPhone, iPad or Android phone. Scan the code in the terminal, then search, pick an episode and watch. Your place is kept on both. Without `--wifi` the page stays on this computer.

- [#965](https://github.com/KitsuneKode/kunai/pull/965) [`38cccc7`](https://github.com/KitsuneKode/kunai/commit/38cccc72bfbf7a97e5e5056709bbb47fde96e281) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Updates download only what changed since the last version, then build the new one from the program you have. The result is checked like a full download, and Kunai fetches the whole version if anything is off. This starts with the update after this one.

### Patch Changes

- [#970](https://github.com/KitsuneKode/kunai/pull/970) [`1f31412`](https://github.com/KitsuneKode/kunai/commit/1f31412dfba3cfdfe0e05bd36261fa7c20702be9) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - When a stream does not start on a phone, Kunai asks another source next. It used to try another file from the same slow one.

- [#961](https://github.com/KitsuneKode/kunai/pull/961) [`1e42452`](https://github.com/KitsuneKode/kunai/commit/1e424527aae76b06de518c620230d35ee5ff14c3) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - VLC opens on a Mac. Kunai started it with two settings that VLC for macOS does not have, so it closed again at once.

- [#960](https://github.com/KitsuneKode/kunai/pull/960) [`88c940d`](https://github.com/KitsuneKode/kunai/commit/88c940d37be0ca054e10c8bec01084c9aaa6947c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - On a Linux machine with no running keyring, such as one you reach over SSH, you can now connect AniList and TMDB. Kunai keeps the login in a file only you can read, and no longer warns about tracker logins you never made.

- [#960](https://github.com/KitsuneKode/kunai/pull/960) [`5cb299e`](https://github.com/KitsuneKode/kunai/commit/5cb299ef2520100972c969c821eb1f78e56ce02f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - An episode paused on one screen and finished on another keeps the newer place when the first player closes.

- [#963](https://github.com/KitsuneKode/kunai/pull/963) [`7a81aec`](https://github.com/KitsuneKode/kunai/commit/7a81aec512de0607aa573e068a8c4e7e8305e79b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The next episode plays in the open window with mpv 0.37 and older, such as the one in Ubuntu 24.04. mpv refused Kunai's command there.

## 0.5.0

### Minor Changes

- Kunai has a new look, starts faster and plays from more sources.

  Artwork fills the screen, everything answers to the mouse as well as the keyboard, and VLC now does nearly everything mpv does. Sources are repaired without a new version, downloads continue where they stopped, and Kanna the pink fox walks about while you choose. Everything that changed is below.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`ac544aa`](https://github.com/KitsuneKode/kunai/commit/ac544aaec63c530ae9f5ceb41672cca8377b8c6f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - When nothing plays, one screen says why with the best next step selected, and artwork stays put while a title loads.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`1dceac9`](https://github.com/KitsuneKode/kunai/commit/1dceac9a88481a64296cdd5eb908959a994df109) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The install command now works on a Mac without Homebrew's OpenSSL and on a Windows PC without Git. The installers check the release signature themselves when OpenSSL 3 is missing. The install and troubleshooting guides are shorter and in plain words.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`6e9db40`](https://github.com/KitsuneKode/kunai/commit/6e9db40ffa2fd1cb138e22f4591efd29316a1703) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - New episode notices arrive again for anime and for shows you follow but have not started, a new season gets one of its own, and the calendar lists every show you watch or follow.

- [#931](https://github.com/KitsuneKode/kunai/pull/931) [`0651f3d`](https://github.com/KitsuneKode/kunai/commit/0651f3d28aeaddd5cac51d34a525caa2d83df551) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Start faster and use less memory in the compiled binary.
  Add AniZone as an anime source and try the movie and series sources that answer best first.
  Keep the search line, pop-ups and keys working on small terminals.
  Keep YouTube subtitles on between videos and explain when a video is unavailable.
  Retry downloads after a dropped connection, and report a failed settings save instead of overwriting the file.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`c3f3271`](https://github.com/KitsuneKode/kunai/commit/c3f3271465393b8264fccc1a6e3cd6f48b42068a) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Anime, series, films and videos each have their own color across the app, and the three sections are tabs you can click on the home screen.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`4c3cbe0`](https://github.com/KitsuneKode/kunai/commit/4c3cbe0ed1973114b30375fa2f8ecd33fa7ecf2e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - `kunai doctor` now says whether Kunai can play, tries your catalogs and first few sources, and shows only the fixes for your system. The full install report moved to `kunai doctor --all`.

- [#943](https://github.com/KitsuneKode/kunai/pull/943) [`404edf2`](https://github.com/KitsuneKode/kunai/commit/404edf2feb44974b1c0f4f61a35857e518be2986) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Watch a trailer inside the title's page in Kitty and Ghostty. Settings has a switch that opens trailers in the player window instead.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`6d71641`](https://github.com/KitsuneKode/kunai/commit/6d71641b163be60e3a853d1fde74c7b96dd514d1) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The episode and season lists show the title, stills and what each episode is about; Tab changes season, Space marks an episode watched, and every letter finds.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`e2c3dfd`](https://github.com/KitsuneKode/kunai/commit/e2c3dfd367887eab125ed7e390df3587ee2c9e17) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Films and shows with many languages or qualities start sooner. Movy and Rivestream no longer check the same stream twice before playing.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`25bce88`](https://github.com/KitsuneKode/kunai/commit/25bce88e24776269850c4f957ed29bcb1a19db8f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Pictures stay put in Kitty and Ghostty while a window is resized, and are sent to the terminal once instead of on every size, page and key.

- [#932](https://github.com/KitsuneKode/kunai/pull/932) [`7c05752`](https://github.com/KitsuneKode/kunai/commit/7c05752549c8fb22895029ee29ab5529b31d1e1f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Redesign the terminal interface around full-screen artwork. Typing anywhere starts a search, and `/` opens every command.
  Add Sumi Sakura, a neutral dark theme, and make it the default. Ember Dusk is still in `/theme`, and a theme you chose is kept.
  Playback has its own screens: which source is being asked, a remote with the time left, a countdown you can start or stop, and what to watch after.
  Kunai no longer hangs on "finding stream" when your chosen source is missing from this version. It says so, and `p` picks another.
  There is no setup to finish any more. `/setup` shows what this computer has.
  The usage question is asked once, when you quit, and shows the whole message.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`1ffd4ea`](https://github.com/KitsuneKode/kunai/commit/1ffd4eaeed14610c5c957104e30137811a173c75) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Up Next is on the home screen with every title in it, Ctrl+N adds the title you are looking at, and W shows the list while you watch.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`02bc6f0`](https://github.com/KitsuneKode/kunai/commit/02bc6f0804c9a07e16f86cdfab2fb9e822501248) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Finishing a film or series gets its own moment, with picks that say why they are there and leave out what you have already watched.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`6d2ef46`](https://github.com/KitsuneKode/kunai/commit/6d2ef46a5469dcdc40f79b2bbbd8894d7a1f2347) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Three more sources: PunkFlix and Kaizoku Films for films and series, and Kaizoku for anime.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`072d996`](https://github.com/KitsuneKode/kunai/commit/072d99663ecc2759dee94b4015ffb2a902610e3f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - PirateXPlay is a new anime source with Hindi, Tamil and Telugu audio next to Japanese and English.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`c03f2a1`](https://github.com/KitsuneKode/kunai/commit/c03f2a12948c21790c89d8b63602c4daae0a6cba) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Press `?` in the player for its keys, an ignored resume prompt now resumes, and messages in the player use plain words.

- [#944](https://github.com/KitsuneKode/kunai/pull/944) [`ea83e33`](https://github.com/KitsuneKode/kunai/commit/ea83e33555ece4e6738435f98cc5d9028e55f92e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - If Kunai ever closes because of an error, it now says so in plain words, keeps the details in a private file and gives you a link to report it.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`f8502b1`](https://github.com/KitsuneKode/kunai/commit/f8502b1729ba419826c3aea7c256a3f68c19f311) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Downloads continue from where they stopped after a pause, a crash or a lost connection, and wait for your connection to come back instead of failing.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`15c082c`](https://github.com/KitsuneKode/kunai/commit/15c082c308ef89900c582612f890e9dae56671ef) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The terminal tab is named after what is playing, and shows its progress and that of downloads in terminals that can.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`3dec928`](https://github.com/KitsuneKode/kunai/commit/3dec928e7b64397e633d4fba120cccb997cb76e7) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Stop the next episode with Esc the moment you press it, and right click a title for its page.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`aa406e0`](https://github.com/KitsuneKode/kunai/commit/aa406e0bdb7f0fd3f631ab2fd5e5fd435d5191b8) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Kanna, the pink fox, now walks about on screen in Kitty and Ghostty: click her to pet her, type /kanna to call her over, and /pet to hide her.

- [#942](https://github.com/KitsuneKode/kunai/pull/942) [`b93fdb6`](https://github.com/KitsuneKode/kunai/commit/b93fdb647f12fc8f5b25671999e967ab6165d280) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Every page now shares one layout, and every message says what happened and what to do next in plain words. The command list opens on the commands that work where you are. The source list marks the one in use. A TMDB key typed into Settings is enough to connect your account, with no restart. `/welcome` plays the opening film again whenever you like.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`29d451a`](https://github.com/KitsuneKode/kunai/commit/29d451aebd98719397af864589f2011374446847) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Picks say why they are there, change every day, leave out what you have watched, and take one key to save or turn down.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`00baf4f`](https://github.com/KitsuneKode/kunai/commit/00baf4f05bed29d968ea12b6d0760be7f45804d2) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - `/sources` shows every source as a paper lantern that lights when it plays. Try one or all of them there, and switch to the one you like. Kanna looks around while they are tried and brings the news.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`7af9fb0`](https://github.com/KitsuneKode/kunai/commit/7af9fb02bcab435f8fbd5e8075aa89da9eaabe76) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Z sets a sleep timer: when it runs out the sound fades, playback stops, and your place is kept. Turn the sound up while it fades to keep watching.

- [#948](https://github.com/KitsuneKode/kunai/pull/948) [`75b3419`](https://github.com/KitsuneKode/kunai/commit/75b34198557c0dc5c3655c290ded389a8e80caab) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Search, trending, schedules and posters keep working on networks that block TMDB or AniList by name.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`cd8418d`](https://github.com/KitsuneKode/kunai/commit/cd8418d91e018d1de473cfcc4a8225c9e9b79e58) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The installer says less, and offers to open Kunai when it is done

  It names the folder it installed to and the one command you need, and pressing Enter
  starts Kunai in the same window. It never asks with `--yes`, in CI or into a file.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`0b8401e`](https://github.com/KitsuneKode/kunai/commit/0b8401e7567ebc4a79afe0c2df3972134e2e5130) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Up Next is still there after a restart, and playlists can be played, shuffled and continued.

- [#938](https://github.com/KitsuneKode/kunai/pull/938) [`48f3460`](https://github.com/KitsuneKode/kunai/commit/48f3460faccd4b2de09ab4c224d65a11343208da) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - macOS, Windows and Linux ARM get the fast-starting build that only Linux x64 had. Kunai opens sooner there and uses much less memory.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`9c3b845`](https://github.com/KitsuneKode/kunai/commit/9c3b845a78b85d387285933e858971be297c3b71) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Up Next has one clear rule: a series you started keeps going before the queue, and an episode you queued is followed by the rest of the queue.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`e6031dd`](https://github.com/KitsuneKode/kunai/commit/e6031dd2323f7e04c7d3ad087b53a1c037c57565) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - VLC does nearly everything mpv does: switch source, quality, audio and subtitles while watching, use your saved languages, and move to another source when a stream dies. You can choose it in Settings.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`9130089`](https://github.com/KitsuneKode/kunai/commit/9130089d731932fb44550dacb82e87003b466b7b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The playing screen is now a remote: Space pauses, the arrows jump and change the volume, `[` and `]` change the speed, and a click on the timeline goes there. It works with mpv and VLC.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`8eb1b43`](https://github.com/KitsuneKode/kunai/commit/8eb1b43be80eb188c58445271e42d14880d25577) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Press Ctrl+G, type /home or click Home to go back to the first screen from anywhere.

- [#956](https://github.com/KitsuneKode/kunai/pull/956) [`1ee557f`](https://github.com/KitsuneKode/kunai/commit/1ee557fa03f9593f2fe75753405a501dddca4f65) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - See an update as it downloads, in `/update` and in `kunai upgrade`, and leave the page while it carries on. `/update` can now install a new version when updates are not automatic, and `/new` lists what the newest version added, each one Enter away.

- [#943](https://github.com/KitsuneKode/kunai/pull/943) [`31ee8fa`](https://github.com/KitsuneKode/kunai/commit/31ee8faf239222ca0a49536ee0cd16f291168ba1) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Show the title you are watching in Discord's member list, with the poster and Kanna on its corner. The progress bar now stops when you pause.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`c1a5ccc`](https://github.com/KitsuneKode/kunai/commit/c1a5ccc54d96582ac4d1d3ed5fe44e90bc1b2d45) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Search forgives typos, opens pasted TMDB, IMDb, AniList, MyAnimeList, YouTube and Kunai links, lists recent searches with ↑, keeps your words when you change lane, and always offers a next step when nothing matches.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`4bad148`](https://github.com/KitsuneKode/kunai/commit/4bad148947df5052ebbfaf7176828a0c78fd091a) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The first start opens with a short film and its own music, then asks what you watch and which colors you like. Any key skips it, and `/welcome` plays it again. Petting Kanna makes her purr, and a finished download plays one note. Settings has a switch for all sounds.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`24f43f6`](https://github.com/KitsuneKode/kunai/commit/24f43f6c3293d23f51aab42d2ef7a19391a39961) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - History, Up Next, playlists, saved titles, downloads and notifications share one screen with artwork, the same keys and mouse, and undo for everything you remove.

- [#944](https://github.com/KitsuneKode/kunai/pull/944) [`7d2c248`](https://github.com/KitsuneKode/kunai/commit/7d2c248a28b8a020836dd6e7c44e9b40a88d6c27) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Show wide artwork beside the text in Windows Terminal, WezTerm, iTerm2, Konsole and VS Code, on every page, and draw sharper pictures in terminals that only have text.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`a44984f`](https://github.com/KitsuneKode/kunai/commit/a44984f04d8ee0456f78f433c9542044c76750bb) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Notifications are grouped by title, never repeat, go away once you have watched the episode, and can show on your desktop if you turn that on.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`6ff1287`](https://github.com/KitsuneKode/kunai/commit/6ff128718c0ee275657b22190d669fbc5cb7440c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - A series now shows all its episodes on its page, colored by rating, with the ones you watched set apart. Press ↓ or click to pick one, and it plays.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`24f43f6`](https://github.com/KitsuneKode/kunai/commit/24f43f6c3293d23f51aab42d2ef7a19391a39961) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The calendar opens on today with the titles you follow first, plays what is out, and says in plain words when the rest arrives.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`5ab9f9f`](https://github.com/KitsuneKode/kunai/commit/5ab9f9f5ea12309e601350061b62b6d655c6544c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Sources, servers, quality, audio and subtitles are one list with tabs, and Esc closes it at once.

- [#934](https://github.com/KitsuneKode/kunai/pull/934) [`00a397c`](https://github.com/KitsuneKode/kunai/commit/00a397c6002315d4c19c7e685091198657008420) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Start films and series with Movy, and add Cineruv and ModiPlay behind it.
  Retire FileSuN, whose operator asks apps to stay away, and three sources that no longer play: VidBolt, AnimeOnsen and AnimeParadise.
  Find more anime on every source by also searching a show's other names.
  Look up source addresses faster when one lookup server is slow.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`60d453a`](https://github.com/KitsuneKode/kunai/commit/60d453a8aa70d322994dc2c5cbd60de1a7e1602c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Sources get fixed without a new version. When a site changes, Kunai downloads the repaired, signed sources by itself and uses them right away. `kunai providers rollback` undoes an update, and Settings can turn this off.

- [#955](https://github.com/KitsuneKode/kunai/pull/955) [`4d0f55f`](https://github.com/KitsuneKode/kunai/commit/4d0f55f27183f27f7fb91a09ad4fe882a5f282a2) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - VLC does more of what mpv does.

  - Kunai now writes in VLC's window: an offer to skip an intro that will not skip by itself (Enter), an offer to start over after resuming (Backspace), and its notices.
  - `n` and `p` in VLC's window play the next and previous episode. They used to start the same episode again.
  - YouTube plays in VLC, with yt-dlp.
  - A stream that sends nothing is given up after 15 seconds, as in mpv.
  - `kunai doctor` says when VLC is missing the plugin that draws subtitles or the one that decodes most videos.

- [#936](https://github.com/KitsuneKode/kunai/pull/936) [`563015a`](https://github.com/KitsuneKode/kunai/commit/563015a6aaf34e82d3b506c11934170556168676) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Say what each screen, setting, command and error means in plain words.
  Call the sites Kunai plays from "sources" everywhere, and use the same names for films, favorites, the queue and the schedule on every screen.
  Tell people what to press when a search finds nothing or a video stops.

- [#938](https://github.com/KitsuneKode/kunai/pull/938) [`4c97161`](https://github.com/KitsuneKode/kunai/commit/4c971611b674cc693d1b84a667014615a62071e3) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The Linux binary is another 17 MB smaller and opens faster the first time after a reboot. Kunai now leaves out the parts of its runtime it never uses.

- [#944](https://github.com/KitsuneKode/kunai/pull/944) [`5307c25`](https://github.com/KitsuneKode/kunai/commit/5307c25ef79c26f461a995fce3d113f5e8d33804) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Buttons, key hints and rows now light up under the pointer, so you can see what a click will press.

- [#937](https://github.com/KitsuneKode/kunai/pull/937) [`91505a3`](https://github.com/KitsuneKode/kunai/commit/91505a31f4e8e4aa39766db74d1a971d86d2bf44) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Kunai starts faster and downloads smaller. The search line appears sooner because clean-up work now waits until the first screen is up, and the Linux binary is about 10 MB smaller.

### Patch Changes

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`6d2ef46`](https://github.com/KitsuneKode/kunai/commit/6d2ef46a5469dcdc40f79b2bbbd8894d7a1f2347) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The quality you choose in Settings now also applies to streams that carry every quality at once, so 1080p starts sooner than 4K.

- [#944](https://github.com/KitsuneKode/kunai/pull/944) [`5307c25`](https://github.com/KitsuneKode/kunai/commit/5307c25ef79c26f461a995fce3d113f5e8d33804) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Buttons are readable in terminals with 16 colors, and a window that is too small says which side to stretch.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`faf9957`](https://github.com/KitsuneKode/kunai/commit/faf9957e75c386e2db09a74f05c7d8c47071f54c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Subtitles picked in Kunai now load in VLC whatever language VLC is set to.

- [#933](https://github.com/KitsuneKode/kunai/pull/933) [`f97a13a`](https://github.com/KitsuneKode/kunai/commit/f97a13a64a131f0b5d1aaec18e9e5dcc1d46bcef) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Stop using MoanaTV, which sends other apps a notice instead of the film.
  Try the next source when one sends a clip under 30 seconds in place of a title, and leave your history alone.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`25bce88`](https://github.com/KitsuneKode/kunai/commit/25bce88e24776269850c4f957ed29bcb1a19db8f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Making a Kitty window narrower no longer leaves scrambled rows behind, and Ctrl+L redraws every page.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`733aa23`](https://github.com/KitsuneKode/kunai/commit/733aa2356d8b00bd8c7dada21cf6ede5790f15e1) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - When the first sources are slow to answer, a backup starts sooner, so fewer titles make you wait.

- [#948](https://github.com/KitsuneKode/kunai/pull/948) [`4d69565`](https://github.com/KitsuneKode/kunai/commit/4d69565eb60a3b3fb12ab684f4bffacce33a5d2c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The terminal no longer repaints when a playback update changes nothing, which saves battery while you watch.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`5cb9b00`](https://github.com/KitsuneKode/kunai/commit/5cb9b00576242f2f8d24eae2de1a9e600d102c62) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Closing the terminal window is no longer treated as a crash, so it leaves no crash report behind.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`ab94700`](https://github.com/KitsuneKode/kunai/commit/ab9470099372d27ce4e970684905083e8f282725) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The home picture appears with the first screen and is brighter. A search with one misspelled word finds the title you meant. The next episode starts after 5 seconds instead of 3, and a title you already saved is no longer removed when you choose to save it.

- [#899](https://github.com/KitsuneKode/kunai/pull/899) [`f21153c`](https://github.com/KitsuneKode/kunai/commit/f21153cd5d56d7d4f216894597341473fe3def52) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Respect mpv’s configured HTTP backend during ordinary playback and omit unused
  FFmpeg reconnect hints on curl-default builds. Keep addon files on FFmpeg when
  curl support is detected so the redirect limit applies. Filter credentials from
  mpv capability probes using the same rules as playback.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`0b890c7`](https://github.com/KitsuneKode/kunai/commit/0b890c7252afd23ed9a3a6b6d4c9f0b038ae3be0) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Stopping a video no longer closes Kunai when mpv shuts down a moment earlier than expected.

- [#908](https://github.com/KitsuneKode/kunai/pull/908) [`1041846`](https://github.com/KitsuneKode/kunai/commit/1041846a5946c4e70a41000746fb2f05f214cbe9) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Make installation more reliable on Linux and macOS.

  ### Fixes
  - Installing two versions at once can no longer discard an in-progress transaction while checking for abandoned downloads.
  - Retrying an interrupted installation cleans up abandoned temporary records and tolerates concurrent removal of the empty transaction directory.
  - The Linux installer recognizes musl when `ldd --version` prints its identity and exits with an error.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`faf9957`](https://github.com/KitsuneKode/kunai/commit/faf9957e75c386e2db09a74f05c7d8c47071f54c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - A notice about the next season no longer comes for a sequel you already started or muted, and season finales are no longer missed when you follow many shows.

- [#957](https://github.com/KitsuneKode/kunai/pull/957) [`4550da7`](https://github.com/KitsuneKode/kunai/commit/4550da731675ed5dc1080729a2021bb8bdf2a565) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - `/stats` counts days, streaks and hours in your own time zone instead of UTC. Anime from every anime source counts as anime, and a day you watched shows in the year even if you finished nothing. Each day has the color of what you watched most, and each title's bar the color of its kind.

- [#933](https://github.com/KitsuneKode/kunai/pull/933) [`f97a13a`](https://github.com/KitsuneKode/kunai/commit/f97a13a64a131f0b5d1aaec18e9e5dcc1d46bcef) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Keep the published source status up to date again, so the docs show which sources work today.

- [#944](https://github.com/KitsuneKode/kunai/pull/944) [`7d2c248`](https://github.com/KitsuneKode/kunai/commit/7d2c248a28b8a020836dd6e7c44e9b40a88d6c27) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Send each picture once in terminals without Kitty graphics, so posters no longer blink when text beside them changes.

- [#929](https://github.com/KitsuneKode/kunai/pull/929) [`067b500`](https://github.com/KitsuneKode/kunai/commit/067b500ea647ea0a93fb42ca14b740bd85e8b608) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Offer Korean audio and subtitles in setup, settings and shell completions.
  Show named dubs separately in Tracks and keep each language paired with its own source labels.
  Keep the current resolution when switching languages if a matching stream is available.
  Prefer a marked original audio track over a default dub in mpv and show measured
  resolve times on healthy provider rows.

  Switch to a waiting provider after a full attempt timeout. Keep trying alternatives
  when two providers share one unreachable DNS host or a provider cancels itself.

  Use YouTube's available audio languages when choosing a track, preserve explicit
  format choices, and recognize portrait video and 4K labels when applying quality limits.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`955fa86`](https://github.com/KitsuneKode/kunai/commit/955fa8611db8f9a7c9c13db5d0c21cd85989a77c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - "Original" audio plays the language a film or series was made in. A Spanish series no longer starts in English because its source lists English first.

- [#932](https://github.com/KitsuneKode/kunai/pull/932) [`7c05752`](https://github.com/KitsuneKode/kunai/commit/7c05752549c8fb22895029ee29ab5529b31d1e1f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Show "Auto-skip in 3s" on the skip button when an intro will be skipped for you, and stop putting quotation marks around its label.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`e6031dd`](https://github.com/KitsuneKode/kunai/commit/e6031dd2323f7e04c7d3ad087b53a1c037c57565) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - If mpv has to reconnect while you are paused, it stays paused.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`6d2ef46`](https://github.com/KitsuneKode/kunai/commit/6d2ef46a5469dcdc40f79b2bbbd8894d7a1f2347) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - When a network drops a connection before it opens, Kunai connects again at once instead of giving up on the source.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`e6031dd`](https://github.com/KitsuneKode/kunai/commit/e6031dd2323f7e04c7d3ad087b53a1c037c57565) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - A YouTube video that VLC cannot open plays in mpv when you have it.

- [#939](https://github.com/KitsuneKode/kunai/pull/939) [`7c358a7`](https://github.com/KitsuneKode/kunai/commit/7c358a763ef98c6c32a6636a21b084789f80ab80) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Artwork behind the text is smooth. Drawn lines no longer have jagged edges.

- [#908](https://github.com/KitsuneKode/kunai/pull/908) [`1041846`](https://github.com/KitsuneKode/kunai/commit/1041846a5946c4e70a41000746fb2f05f214cbe9) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Fix first-run permission checks in `kunai doctor`.

  ### Fixes
  - A new profile can start inside nested folders that do not exist yet. Doctor checks the nearest existing directory without writing files and reports paths blocked by regular files.

- [#943](https://github.com/KitsuneKode/kunai/pull/943) [`0ef1a00`](https://github.com/KitsuneKode/kunai/commit/0ef1a000ab2a4f2c703ee724f547ac1c192f331e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Stay on the finished episode when you dismiss the countdown or choose to stop after it.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`46d39a5`](https://github.com/KitsuneKode/kunai/commit/46d39a54f6ab0fb9de25077a7d564f4b17df49fa) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Title pages and results agree on episode counts, a finished season no longer says airing, and YouTube shows channel, length and age in plain words.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`9eac3ef`](https://github.com/KitsuneKode/kunai/commit/9eac3ef472d329028b37ee2fc5f597159f4d4abe) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Pictures from the page underneath no longer appear on top of History and other lists in Sixel terminals, and terminals with 16 colors show the wide artwork.

- [#946](https://github.com/KitsuneKode/kunai/pull/946) [`e6031dd`](https://github.com/KitsuneKode/kunai/commit/e6031dd2323f7e04c7d3ad087b53a1c037c57565) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - VLC remembers the right place after you rewind, an episode counts as finished when Kunai skips its credits, and pressing Stop in VLC returns you to Kunai.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`b18fd03`](https://github.com/KitsuneKode/kunai/commit/b18fd0350d1c2953741a0f47cc5efbc0fd2fa9c5) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - While something loads, Kunai lists every source it is asking and which ones don't have it. A title nobody has is reported sooner, and "Buffering" goes away as soon as the picture moves again.

- [#943](https://github.com/KitsuneKode/kunai/pull/943) [`88014cd`](https://github.com/KitsuneKode/kunai/commit/88014cd81250557034e76c54022e77dfb717e899) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Move to another source when a stream freezes for good, for example after a seek or a reload that never finishes, and keep your place. Waking the computer no longer counts as a frozen stream.

- [#930](https://github.com/KitsuneKode/kunai/pull/930) [`c25b6ca`](https://github.com/KitsuneKode/kunai/commit/c25b6ca76351d6279cc0a4aa65716b4bc4c94504) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Remove shared TMDB credentials from release builds. Catalog browsing uses keyless mirrors by default. For direct lookups or to connect a TMDB account, add your own key in Settings → Accounts. Existing sessions stay on disk while the key is missing.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`7af9fb0`](https://github.com/KitsuneKode/kunai/commit/7af9fb02bcab435f8fbd5e8075aa89da9eaabe76) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The title menu is named after the title and lists only what you can do right now, and problems on the home screen are said in plain words.

- [#952](https://github.com/KitsuneKode/kunai/pull/952) [`1ffd4ea`](https://github.com/KitsuneKode/kunai/commit/1ffd4eaeed14610c5c957104e30137811a173c75) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - An episode picked from Up Next now plays right away instead of asking where to start.

- [#947](https://github.com/KitsuneKode/kunai/pull/947) [`3f2756f`](https://github.com/KitsuneKode/kunai/commit/3f2756f22584ec761b62b8644004dbc30a7b48cf) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Source fixes can reach installed copies of Kunai between releases, with a second address when the first is blocked.

- [#948](https://github.com/KitsuneKode/kunai/pull/948) [`75b3419`](https://github.com/KitsuneKode/kunai/commit/75b34198557c0dc5c3655c290ded389a8e80caab) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Changing episodes no longer waits again and again for a subtitle track that mpv stopped answering for.

- [#944](https://github.com/KitsuneKode/kunai/pull/944) [`ea83e33`](https://github.com/KitsuneKode/kunai/commit/ea83e33555ece4e6738435f98cc5d9028e55f92e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Remove picture and subtitle files left in the temp folder when a terminal was closed or Kunai stopped early.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`22b087a`](https://github.com/KitsuneKode/kunai/commit/22b087adfae5300a9849e8f9a8d111475b09be5a) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - When a source fails, Kunai now tries the backups in the order that worked best across twelve films and series and twelve anime.

- [#933](https://github.com/KitsuneKode/kunai/pull/933) [`f97a13a`](https://github.com/KitsuneKode/kunai/commit/f97a13a64a131f0b5d1aaec18e9e5dcc1d46bcef) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Answer an anime search from the next source when the first one is slow, instead of waiting for it to give up.

- [#941](https://github.com/KitsuneKode/kunai/pull/941) [`f48efa9`](https://github.com/KitsuneKode/kunai/commit/f48efa92686531533ff25bce6986f6f1a6f0abed) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - The failed screen says what happened: no stream was found, and which sources were asked. If your system has no install command for the player, Kunai links to its download page.

- [#943](https://github.com/KitsuneKode/kunai/pull/943) [`88014cd`](https://github.com/KitsuneKode/kunai/commit/88014cd81250557034e76c54022e77dfb717e899) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Try a failed download again when its waiting time is over, without needing another download to start.

## 0.4.1

### Patch Changes

- [#897](https://github.com/KitsuneKode/kunai/pull/897) [`be2839b`](https://github.com/KitsuneKode/kunai/commit/be2839b84e2768c6a22466aa2ab90fc8609447b4) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Stop replaying external-subtitle removals after mpv rejects one or after the
  removal has already succeeded.

- [#924](https://github.com/KitsuneKode/kunai/pull/924) [`529b8d1`](https://github.com/KitsuneKode/kunai/commit/529b8d1309fe62a8028f7f8c56c4fc6ab0070f5e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Playback rescue, relay outage fallback, and honest provider health — plus a
  structural cleanup of the largest provider adapters.

  ### Fixes
  - **Frozen streams now rescue themselves.** A stream that froze mid-playback —
    including the trickling-server shape where bytes keep dripping in but the
    picture never moves — previously sat frozen forever with no failover. The
    watchdog now treats a media clock frozen for 30+ seconds as ground truth
    whatever the bytes are doing, reloads the stream in place, and fails over to
    the next source when reloading does not help.
  - **A dead relay deployment no longer poisons relay-routed providers.** A
    crashed or unresponsive relay host (serverless platform failures included)
    now falls back to direct connections under `fallbackToDirect` instead of
    failing every relay-routed resolve. Genuine upstream failures through a
    healthy relay stay final exactly as before. When the fallback engages, a
    warning in diagnostics names the real fix: redeploy the relay or turn it
    off in settings → providers → relay.
  - **Provider health readings now age out.** One transient failure no longer
    stains a provider's picker row forever — failure evidence expires on the
    same horizon the status ladder already used, and aged-out rows say so
    honestly instead of warning indefinitely or claiming a success that never
    happened.
  - VidLink's decrypted-stream memory cache no longer grows past its cap when
    re-reading persisted entries, and playback completion math rejects
    NaN/Infinity durations instead of corrupting watch state.

- **KickAssAnime resolves through its latest domain rotation.** The old
  domain still answers but redirects every API call to the new one; Kunai now
  reads the redirect by hand, adopts the rotation only when the target is
  shaped like every KickAssAnime domain so far, and re-asks with the original
  verb instead of following into a rewritten 404.
- **The anime lane default moves to AniLight.** HiAnime remains first fallback
  and keeps serving networks that reach it, but it now Cloudflare-blocks some
  network positions structurally — the release signoff failed its anime lane
  from datacenter egress twice while passing every lane residentially. AniLight
  resolves and probes from every vantage with full sub+dub coverage, so fresh
  installs and inherited defaults move; a provider you chose yourself is never
  touched. KickAssAnime rejoins the front of the fallback order behind HiAnime.

  ### Internal
  - The three largest provider adapters were decomposed into single-owner
    modules (miruro −27%, allmanga −18%, rivestream −10%), executable
    architecture invariants now prove every runtime cache is bounded, 52 landed
    planning docs were archived, and provider health gained a rolling median
    resolve-latency signal for fallback ordering.

- [#896](https://github.com/KitsuneKode/kunai/pull/896) [`2f50bbd`](https://github.com/KitsuneKode/kunai/commit/2f50bbd68798eab643eaaf27c3ee826d49eca6a5) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Show the playback loading shell as soon as a play request enters PlaybackPhase, with honest pre-resolve staging instead of waiting through silent dependency and catalog bootstrap work.

- [#894](https://github.com/KitsuneKode/kunai/pull/894) [`f63aa8c`](https://github.com/KitsuneKode/kunai/commit/f63aa8c2c876f0ee59c74a0e81f2a70be6ee228b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Balanced playback startup now keeps its 1080p promise.

  ### Fixes
  - `balanced` startup no longer drifts to 2160p just because a provider lists a
    higher rung. Kunai picks the best ready stream at or below 1080p first, only
    stepping above 1080p when no such rung exists; `quality-first` and explicit
    quality pins still opt into higher playback.
  - HiAnime and AnimeGG resolve gates no longer spend their probe budget on a
    dead host's sibling quality rungs: a host-scoped refusal skips that host and
    the walk reaches the next host instead of ending exhausted.

- [#892](https://github.com/KitsuneKode/kunai/pull/892) [`45e9123`](https://github.com/KitsuneKode/kunai/commit/45e9123b00352b5e1fd3e563f542b57f3352804c) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - A shell polish update: one way to confirm and back out of anything, a useful
  app when the network is gone, a Now Playing deck that says what is playing, a
  quiet plain mode, and Kanna drawn at the moments she belongs to.

  ### Highlights
  - **Expanded direct provider roster & Revision 14 defaults:** Added **MoanaTV**
    (4K HDR10 + multi-audio + 30+ subtitle tracks) and **AnimeOnsen** (self-hosted
    MPEG-DASH + native ASS softsubs), promoted fast verified backends to the front
    of Movie/TV and Anime lanes, tightened cold-start hedging budgets, wired
    speculative movie stream prefetch on browse dwell, and fixed rolling median
    latency tracking for adaptive fallback ordering.
  - **Playback reliability & Wayland `mpv` stability:** Fixed first-frame Wayland
    `mpv` crashes, eliminated pre-launch timing stalls on fallback wins, unlocked
    feature-length 4K HLS playlist probing (1 MiB bounded probe cap), and fixed
    `tmdb:<id>` prefix normalization for new releases.
  - Every destructive action (removing from History, Up Next, Library,
    Downloads or a playlist) now asks the same way: an inline `[y] / [esc]`
    strip on the row itself, never a full-screen modal. Escape backs out one
    step at a time in a single order everywhere: confirmation, prompt, typed
    filter, nested pane, picker, overlay, then the screen.
  - Offline is a first-class mode. Browse shows your ready downloads and history
    marked `⬇ offline` instead of rows that cannot load, search looks through
    local titles first, catalog-only commands stay visible but disabled with
    `needs a connection`, Calendar shows its cached schedule with its age, and
    queued downloads wait for the connection instead of failing.
  - Now Playing shows the real transport state in the header (`▸ playing`,
    `⏸ paused`, `◌ buffering`, seeking or stalled) instead of `● ready`, frames
    the poster like the details sheet, and lists the keys that work for this
    title in one GO strip.
  - Kanna appears at the real moments of a start: searching while providers
    race, getting ready when the player is prepared, watching once playback
    starts, and on failures or empty results. Kitty and Ghostty animate her
    natively; iTerm2, WezTerm and Sixel terminals show the still; every other
    terminal gets her line of text.

  ### Fixes
  - One refused connection no longer flips the whole app offline. Kunai goes
    offline only when three different hosts fail or the system reports no
    network, and provider, poster and subtitle failures never count.
  - Plain and screen-reader mode (`--plain`, `KUNAI_PLAIN`) stops ticking and
    clearing the screen. The loading clock speaks at 2, 5, 10 and 20 seconds and
    then every 10, the search box reads `(empty, e.g. …)` instead of an example
    title, and Downloads uses the full width without its side rail.
  - Settings rows fit narrow terminals on one line, say whether a change applies
    now, at the next playback or at the next launch, and explain rows locked by a
    `KUNAI_…` environment variable. The Discord open-URL row, which never did
    anything, is gone.
  - Two quick keypresses on a confirmation can no longer act on a stale row, and
    Escape on an armed Up Next removal cancels the removal instead of closing the
    overlay.
  - The release publisher no longer mistakes a staged npm version for a
    published one.

## 0.4.0

A focused watching update: a two-screen first run, clearer search and
recovery, five more providers, accurate source and subtitle controls, and safer
persistence, downloads and native installation.

### Highlights

- The first run is two setup screens instead of six: what you watch, with a
  one-line check of this machine, then the usage-sharing question. Press `m`
  on the first screen, or run `/setup` or `kunai --setup`, for the full setup.
  A launch that says where to go (`-S`, `-i`, `--continue`, `--history`,
  `--offline`, `--download` or a share link) skips setup and writes nothing
  about it, so the next plain `kunai` still offers it.
- Five more providers: VidBolt and FileSuN for movies and series, and AniLight,
  Anidap and AnimeParadise for anime. Each joins the end of its fallback order.
- Keep search history, type-ahead requests and suggestions scoped to the active
  mode and provider. Cancel stale requests and submit the latest input even
  when typing and Enter arrive in the same frame.
- Preview the selected title from suggestions and command-palette title rows.
  Use YouTube artwork and video identity without mixing in anime or TMDB data.
- Make mouse and keyboard controls agree across Browse, Library, Up Next,
  Tracks, Settings and setup. Guard unavailable actions, show press feedback,
  and cancel clicks when overlays or moved targets invalidate them.
- Recover from failed playback through visible provider controls and a
  consistent Shift+F fallback action, with accurate attempt and loading states.
- Choose VLC as the desktop player with `--player vlc` or once in Settings.
  Kunai observes it like mpv: progress, resume, auto-skip, and the next episode
  in the same window. With VLC installed and no mpv, the default `auto` plays
  in VLC instead of asking you to install mpv first. Startup, setup,
  `kunai doctor` and both installers apply that one rule, so a VLC-only
  machine is no longer told that nothing can play.
- Playback counts as started only once a video frame is decoded (audio for an
  audio-only stream). A stream that
  never decodes, or sends nothing for 15 seconds, fails over to the next
  source, and a failing 4K stream first steps down to 1080p on the same source.
- A stream that dies mid-episode continues on the next source from the same
  moment, in the same window, after one reload of the same link. A source that
  fails before your resume point no longer restarts the episode from 0:00, and
  `manual` recovery mode no longer moves to another provider on its own.
- Tap and click through the shell: History, every picker, Notifications,
  Downloads, the guide, the checklist, the Schedule and a title's details. A
  click on any key hint presses that key. Portrait phone terminals get a
  single-column layout instead of a resize prompt.

### Catalog and settings

- Keep series details and episodes available from the last successful TMDB lookup.
  Search can fall back to Wikidata, and the series calendar can use TVmaze through
  mapped IDs. Diagnostics shows which source answered.
- Trending and recommendations retain usable results during upstream failures.
  Shared AniList requests reduce duplicate work across anime surfaces.
- Settings groups preferences into five sections. Add or remove personal TMDB and
  Wyzie keys there. Kunai uses the OS vault when available.
- With a TMDB key, yours or the one built into a release, Kunai asks TMDB
  directly first and keeps the third-party mirrors as the fallback. Without a
  key it asks the mirrors first. Keys are never sent to a mirror.
- Turn on `discoverShowOnStartup` and a plain `kunai` opens Discover first.
  Before, the setting only printed a hint. A launch that names a destination
  still goes there.
- Set Continue's source preference to `ask` and Kunai asks, on any continue
  launch and not only from History, whether to play the downloaded copy or
  stream online when both are ready. With no terminal to answer it streams;
  with no connection it plays the download.
- A signed provider hotfix manifest delivers supported configuration updates.
  HDR and Dolby Vision selections preserve the chosen playback route.
- The details sheet shows your progress and where a title is available. Anime
  Discover gets personal rails from AniList.
- Connecting a tracker turns its sync on and disconnecting turns it off.
  Trackers' `Retry-After` is honoured across batches.
- A TMDB mirror that refuses or stalls no longer holds up catalog lookups:
  Kunai moves on to direct TMDB within a short budget and never sends your key
  to a mirror. A slower earlier request can no longer undo a refresh, and a
  failed season or recommendation lookup is not cached as an empty answer.

### Playback and providers

- Preserve exact YouTube format IDs through quality selection and the options
  passed to yt-dlp. Quality changes retain the active client; client changes
  retain a compatible format; Auto returns to automatic selection. Deduplicate
  equivalent quality rows and hide redundant provider choices.
- Reuse already attached subtitle tracks when changing language. Reconcile
  native mpv selection and visibility, explicit Off, preferred-language late
  discovery and replacement files without multiplying tracks or overwriting
  an acknowledged preference with a stale observation.
- Keep every YouTube caption language in the subtitle inventory. Tracks that
  differ only by URL query merge only when their language agrees, so `?lang=en`
  and `?lang=fr` stay separate, while re-signed copies of one file still merge.
  The preferred language is selected and download sidecars are labeled
  correctly.
- Expand supported HLS variants and manifest audio/subtitle renditions while
  preserving source identity and request headers. Present adaptive DASH as an
  honest Auto choice when independent representations are not selectable.
- Update provider extraction, failure classification, cancellation and endpoint
  health handling. Probe candidate media before reporting resolve success;
  rejected streams are not offered as playable quality choices. Empty provider
  replies become no-source results rather than internal errors.
- New profiles use VidLink for movies/series and HiAnime for anime. The remaining
  movie/series order is Movy, Rivestream, VidRock, Videasy, VidBolt, FileSuN;
  the anime order is KickAssAnime, AnimeGG, Miruro, AniLight, Anidap,
  AnimeParadise, AllManga. Profiles that kept the previous defaults move to this order; a
  reordered list is left alone. On the 2026-11-26 live runs Rivestream timed
  out, VidRock's streams answered 502, Videasy and Miruro resolved nothing and
  AllManga stopped at a CAPTCHA, so they sit behind the providers that played;
  see Known issues. Availability remains dependent on
  each upstream service and the user's network.
- The five new providers each played a checked video frame on 2026-11-27 and
  start at the end of their order. VidBolt (movies/series) offers several
  servers, up to 1080p, with multiple audio and subtitle languages, but is slow:
  resolves took 10 to 22 seconds and one of four test titles timed out. FileSuN
  (movies/series) has one server and reached 720p. AniLight and Anidap (anime)
  serve sub and dub; some Anidap servers share a backend with HiAnime or
  KickAssAnime, so they are not all extra capacity. AnimeParadise (anime) is
  sub only, at 1080p.
- The provider picker (`/provider`, and the one shown after a playback error)
  states where each provider stands: `healthy`, `degraded` or `down` with the
  failure count and how long ago, quarantined endpoints,
  `failing on this title`, a dated `known issue`, or `not checked yet`. One
  footer carries the keys and the highlighted provider's state. The order is
  still your configured order and a provider marked down can still be chosen.
  VidLink and VidRock no longer both answer to "P-Stream".
- Changing episode, source or provider keeps your saved position on VLC and
  one-shot mpv. They cannot show mpv's Resume / Start over prompt and used to
  restart the episode. A restart you asked for, or a share-link timestamp,
  still wins.
- `--quality`, `--audio` and `--sub` now apply to YouTube for the session.
  Editing one YouTube language setting no longer saves the other launch-flag
  values to `config.json`.
- Hardware decoding is a setting: **Settings › Playback**, `mpvHwdec`, or
  `--mpv-hwdec` for one run. The default `mpv-default` passes nothing, so your
  mpv.conf and mpv's own default decide. `auto` checks once, cached for seven
  days, that mpv can decode on the GPU, then passes `--hwdec=auto-safe`;
  `auto-safe`, `auto-copy`, `off` and a named decoder go to mpv as given. A
  failed or missing check never blocks playback, and `kunai doctor` reports the
  mode and the value it will pass. The setting applies when an mpv process
  starts.
- When audio and video drift more than about 0.3 seconds apart and stay there,
  Kunai seeks to the current position to bring them back, at most twice per
  episode. It leaves pauses, seeks, buffering, reconnects and live streams
  alone, and applies to the persistent mpv window only. Turn it off with
  `mpvAvsyncRecovery: false` or `--mpv-avsync-recovery off`.
- The provider order and platform support tables in the docs are generated
  from the shipped code, so they no longer list a provider that is not
  registered.
- AllManga stays registered and moves to the end of the default anime order.
  On 2026-11-28 its pinned build-193 crypto still bootstrapped, and a Solo
  Leveling catalog still loaded in sub and dub, but the one stream resolve
  stopped at a CAPTCHA before any URL or decoded frame. Profiles that still
  have the previous default anime order pick up the new one; a custom order
  is left alone.
- Retire AniDB from the production roster. Migrate retired selections and remove
  its priority/pin entries without deleting history, offline files or unrelated
  provider preferences. Keep Videasy and AllAnime registered.
- Startup failover skips dead sources, wraps around and stops A→B→A loops. In
  guided and fallback-first modes a provider that is down is tried last and the
  provider that last worked for a title starts first. HLS variants are ranked by
  measured resolution, not advertised bandwidth.
- Provider site lookups use DNS-over-HTTPS (Cloudflare, `1.1.1.1`) so networks
  that block providers by DNS still reach them, falling back to system DNS.
  Video hosts and local addresses keep system DNS. Turn it off in
  **Settings › Sources › DNS-over-HTTPS** or with `KUNAI_DOH_DISABLE=1`.
- A backward seek is no longer mistaken for a stall. Share links, queue rows,
  `/watch` and Calendar continuations each play the episode they name.
- Preserve trusted resume positions on quit. Automatic completion requires
  natural EOF and observed progress; duration-only or near-end events do not
  silently mark an unfinished episode watched.
- Improve provider-native season/episode identity, dub selection and validated
  offline playback, including titles with more than 100 downloaded assets.
- Stremio addons are experimental and off by default. Review and accept the
  playback risk in **Settings > Sources > Experimental: Stremio addons** or
  with `kunai addons enable`. In scripts or with redirected streams, opt in
  explicitly with `kunai addons enable --accept-risk`. Add movie and series sources with
  `kunai addons add <manifest-url>` (or `--stdin` to keep it out of argv).
  `kunai addons disable` stops addon use at the next resolve and keeps the
  installed list. Only direct video files are supported; downloads and
  Android handoff do not use addons. Full addon URLs are never shown or logged.
- When playback never starts, Kunai shows the playback-issue panel with the
  reason and recovery keys instead of opening Tracks. A provider switch names
  the provider it left and the one it moved to, and where playback will resume.
  The header says Resolving until the player is actually running.

### Search and terminal interaction

- Show Kitty poster previews inside tmux 3.3+ when passthrough is enabled and
  the outer terminal supports Unicode placeholders.
- Show native Sixel previews when tmux 3.4+ reports Sixel support.
- Reduce banding in Sixel posters and use more colours on terminals that report
  a larger palette.
- Fit graphics posters to measured terminal cell sizes and refresh them on
  resize.
- Display Kitty posters in WezTerm with Kitty graphics enabled.

- Add direct title launches from the command palette, notification episode
  launches and bounded detail prefetching. Keep command matching and title
  matching distinct, and prevent palette typing from firing playback hotkeys.
- Add session undo for supported reversible library actions, contextual tips
  with a disable control, and clearer download, queue and empty-state feedback.
- Measure terminal display cells and complete grapheme clusters when wrapping
  or truncating titles. Improve selected-row contrast, compact layouts,
  reduced-motion behavior and settled-work status reporting.
- Sanitize untrusted terminal text, including OSC sequences terminated by the
  string terminator, without damaging normal Unicode titles.
- Plain and screen-reader mode, light and high-contrast themes, and `NO_COLOR`
  support.
- Browse takes typing as soon as it opens, while its first picks load, and
  picks that arrive later do not take focus from the search field. With
  nothing cached it offers `/trending`, `/calendar` and `/random`. An empty
  search names the lane it searched and the key that switches lanes.
- When the results list has the keyboard, the search field says
  `results own keys · Esc search` instead of silently ignoring what you type.
- A failed playback shows one `Next` line between the cause and the evidence:
  the key to press, or the install command for this machine.
- The command palette ranks exact and prefix matches first, so `/sm` jumps to a
  queued title that starts with "sm", and a query that matches nothing offers
  `Search catalog for …` in the current mode. "Where to start?" is a short
  action list without a filter box.
- Browse, the palette, the header and post-play fit 40-column terminals. Empty
  lists no longer show keys that do nothing, the details sheet, Calendar
  failures and Tracks read cleanly at every width, and `kunai doctor` lists
  errors first.

### State safety and privacy

- `KUNAI_CONFIG_DIR` now selects a whole profile. Config, both databases, the
  cache, scratch files, credentials and the installed binary all live under
  that one directory, in `config`, `data`, `cache`, `tmp` and `bin`. Before,
  the installers read the variable and the running app did not, so a run meant
  for a separate profile could still open your real history.
- A profile directory must be an absolute path used for nothing else. An empty
  or relative value is an error, not a fallback to the defaults. Kunai
  refuses the filesystem root, your home directory or a parent of it, and
  anything that overlaps its default directories. It claims a new or empty
  directory by writing a `.kunai-profile` marker and never adopts a nonempty
  directory without one. A refused profile exits with status 2 and says why.
  Uninstall's purge removes only `config`, `data`, `cache`, `tmp` and the
  launcher; the directory, its marker and anything else in it stay.
- A profile install puts a launcher in `<root>/bin` (`kunai`, or `kunai.cmd`
  on Windows) that uses its own profile with no variable set. Profile installs
  are binary-only, never change PATH or shell startup files, and do not
  register the `kunai://` handler. Credentials stay in a file inside the
  profile, not the OS vault. Android ignores the variable.
- **If you already set `KUNAI_CONFIG_DIR`:** the app now honours it. Nothing is
  copied or moved, so a launch with the variable set uses that directory, not
  your existing history and settings, and is refused if the directory is
  nonempty and unmarked. Unset the variable to keep using your existing
  profile, which is unchanged. For a separate profile, point it at a new or
  empty directory and reinstall there with `kunai install` or the installer
  script. Do not copy the old `install.json`; it records absolute paths.
- AniList sync marks a title Completed only when its last episode is finished.
  Finishing a middle episode records progress, re-watching an early episode no
  longer demotes a completed title, and progress never moves backward.
- Serialize configuration changes and preserve concurrent profile, credential
  and preference updates. Refuse an unlocked save after contention rather than
  overwriting another instance's changes.
- Preserve healthy SQLite databases on contention and permission failures.
  Fence queue and download work by ownership and generation; cancelled or
  superseded workers cannot launch or complete a successor's operation.
- Make download removal and retained-file results truthful. Validate ownership
  before recovery, preserve uncertain files, and keep job and asset updates
  consistent when removal fails.
- Keep tracker credentials in the native vault when available, retain unrelated
  credentials during scoped changes, and avoid exposing media credentials in
  command-line arguments and diagnostics.
- Validate provider fetch targets and pin guarded connections to the checked
  address across redirects. Bound materialization and archive handling, use
  private temporary directories, and keep credentials scoped to their origin.
- Desktop VLC applies the same checks as mpv: HTTP(S) provider targets only,
  the addon direct-media preflight, and no shell secrets in its environment.
  Provider DNS-over-HTTPS refuses redirects off the web and never pins curl to
  a private address. Signed provider hotfixes follow GitHub's download
  redirect, and `kunai providers update` uses the pinned channel by default.
- Preserve analytics opt-out and identity rotation across pending responses and
  concurrent saves. Setup requires an explicit consent action. Tests, installer
  fixtures and debug sandboxes isolate storage and suppress analytics; the
  dedicated analytics smoke only accepts an explicit numeric-loopback endpoint.
- Opt-in usage pings now carry an id that changes every calendar month (an
  HMAC of the local id, which never leaves the machine), the month you opted in
  and the day, and no timestamp. Android reports `android`. Setup's consent
  screen pre-selects neither answer. `kunai analytics log` shows every ping
  exactly as sent, and `kunai analytics preview` the next one; neither sends
  anything.
- Releases carry `install.marker` and `update.marker`. With usage analytics on,
  the installers and the native updater fetch one once after a successful
  install or update, so GitHub can count them; Kunai receives nothing. With
  analytics off nothing is fetched, and `DO_NOT_TRACK`, `CI` and
  `KUNAI_NO_MARKER` skip it either way.

### Performance and distribution

- Install through the project’s Homebrew tap or Scoop bucket. Signed releases
  include a checksum-pinned Arch PKGBUILD. The native updater and branded
  installers authenticate both checksum manifests when built with the release key.
- Native bytecode builds reduce startup work on supported targets.
- Refresh the Bun 1.4.5, TypeScript 7 and Ink 8 toolchain with compatible package
  updates. Reduce redundant provider/watchlist work, batch playlist imports,
  bound poster-cache recovery and buffer mpv IPC writes without leaking expired
  commands or stalled queues.
- Strengthen native update, rollback and activation locking on Linux, macOS and
  Windows. Verify archive contents, size bounds and both transport/payload
  checksums before activation; malformed or failed downloads leave the active
  installation intact. An upgrade that finishes after a newer version was
  installed no longer rolls it back; pinned installs and rollback can still
  select an older version.
- Keep the npm launcher separate from native platform payloads. Synchronize all
  ten optional platform-package versions and preserve exact candidate bytes,
  checksum manifests and attestations through the protected release workflow.
- Improve Windows helper discovery and verified provisioning, exact winget
  guidance, Flatpak mpv discovery and installer wording.
- The installers run the new binary once before calling the install done. If it
  cannot start, they keep your previous version active and print the fix for
  your system, such as `apk add libstdc++ libgcc` on Alpine, which the musl
  binary needs. `install.sh` no longer needs `awk`, works with the bash 3.2
  that ships with macOS, and checks that npm, Bun and source installs land on
  your PATH, including an npm global folder it cannot write to.
  `kunai uninstall --purge` names your downloaded videos before deleting them,
  and a plain uninstall on Windows keeps your data.
- Add experimental Android Termux targets and guarded external-player handoff.
  This is not a supported full mobile application; accepted OS handoff does not
  prove decoded playback, progress, completion or autoplay. The launcher gets
  the Android runtime environment `app_process` needs, a launch is bounded to
  ten seconds and cancellable, and `kunai doctor` on Termux checks for an
  intent launcher instead of desktop mpv.
- Harden CI against zero-task and cache-replay false passes, retain gate
  evidence, and exercise installer and lifecycle contracts across platforms.

### Reliability fixes

- Handle OAuth callback bind failures, resolve relative HLS segments against the
  final redirect URL, and cancel abandoned provider requests and prefetches.
- Bound relay response reads. Concurrent catalog lookups can cancel independently,
  and an abandoned request can no longer overwrite a successful retry.
- Preserve healthy cache entries after malformed responses. Mark AniList titles
  completed at their final episode, and handle hardware next/previous media keys.
- Send macOS Keychain writes through stdin. Check that the Windows vault can
  store, retrieve and delete a probe before using it. Report a file fallback.
- On Windows, a native install whose data folder is named `data` starts
  normally instead of being mistaken for a dedicated profile. A layout Kunai
  cannot classify explains how to fix it.

### Known issues

- AllManga stops at a CAPTCHA before returning a stream on the networks
  tested, as of 2026-11-28 ([#724](https://github.com/KitsuneKode/kunai/issues/724)).
  Its catalog still loads and its stream authorization is current, so it stays
  registered at the end of the anime order, and Kunai moves on to the next
  provider when it fails.
- VidRock's streams answer HTTP 502 and Videasy's resolves time out on the
  networks tested, as of 2026-11-27. Both stay in the movie/series order
  behind the providers that played, and the provider picker marks each
  `known issue` until it resolves once on your device.
- Windows: an install that sets `KUNAI_DATA_DIR` to a folder named `data`
  without using `KUNAI_CONFIG_DIR` (for example `C:\tools\kunai\data`) is
  mistaken for a profile and refuses to start with
  `has no valid .kunai-profile ownership marker`
  ([#864](https://github.com/KitsuneKode/kunai/issues/864)). Give the data
  folder another name. Default installs are not affected.

### Scope and qualification

- This release prioritizes the existing watching experience. Chromecast, the
  manga/comic reader, live TV/sports and torrent/debrid are outside its scope.
  Expanded YouTube channel browsing and recommendation features remain follow-up
  work; current source/quality improvements do not imply those features exist.
- Provider recovery does not guarantee every title is available. Live default
  route signoff, exact candidate installation/provenance checks and protected
  publication remain release gates. Local tests alone are not live playback or
  physical mobile-device qualification.
- Website footer, Kanna pause/resume and discovery metadata improvements ship
  through the website deployment. A merged source change does not establish
  that a hosted deployment has completed.

### Contributors

Thanks [@KitsuneKode](https://github.com/KitsuneKode) for the implementation.
The [full change history](https://github.com/KitsuneKode/kunai/compare/v0.3.0...v0.4.0)
retains the individual changes and their attribution.

## 0.3.0

### Minor Changes

- Give Kunai a mascot, and one of her rather than two.

  Kanna is a rose kitsune. A **kanna** (鉋) is a Japanese hand plane. You run it
  over rough wood and the roughness leaves in one curl. Kunai is the blade; she is
  who holds it.

  - **She appears where waiting happens, and nowhere else.** Setup, the setup
    summary, the goodbye screen, and (as one short line of text) every empty and
    error state. That text tier is the one that matters: the illustrated fox needs
    a graphics protocol and reaches four terminals, while copy reaches all of them.
    She is silent on `loading`, `info` and `success`, which already say what is
    happening.
  - **`KUNAI_PET=off` retires her entirely**, text included; `glyph` pins the
    portable 🦊; non-TTY output gets neither, instead of a stray emoji in a pipe.
  - **Quitting is no longer slower for people who never see her.** The exit
    animation budget had tripled as a constant, so every user paid 440ms on every
    quit for a still that most terminals would never paint. It is now derived from
    whether the still will actually render.

  Kunai had been shipping two mascots. A pixel-grid generator called itself the
  source of truth and fed the README hero, both social cards, the GitHub preview
  and the Discord icon, so everything a person met _before_ installing was a
  different animal from the one inside the program. There is now a single traced
  vector source, and every one of those surfaces renders from it.

  She appears in the terminal where the session is actually waiting: while
  providers are being raced, on the beat where a stream is handed to mpv, and when
  a resolve fails. One rule keeps that from becoming clutter: she never competes
  with content artwork, so where a poster renders she does not. Failure is the one
  exception, because a surface explaining what went wrong outranks a picture.

  Every surface reports what the session is _doing_ and a single host decides what
  to draw. That is what retires the three poses which were embedded in the binary
  with no way to reach them, and it is enforced: one test fails if an embedded pose
  becomes undrawable, another if a moment has no reporter.

  On the docs site she roams, and she is an animal with attention rather than a
  cursor mirror. She has to notice a movement (small ones are ignored), take a beat
  to decide, walk over, and settle _beside_ you rather than on you; anything that
  lands under the pointer reads as cursor decoration. Changing direction mid-walk
  costs her a moment of speed instead of snapping. At rest she watches you, gets
  bored, and only then curls up. She is goofier there than in the terminal on
  purpose: the CLI is her at work, where a chatty line in someone's shell is a bug.

  The browser tab is hers too: the favicon is Kanna rather than the blade mark,
  which stays as the insignia on badges and the cards.

  Fixes found while building it, all pre-existing:

  - **Ctrl-K search on the docs site returned nothing for every term.** The route
    declared `dynamic = "force-static"` while exporting a `GET` that answers one
    `?query=` per request, so Next prerendered it once with no query and served
    that forever. The built payload was two bytes.
  - **A failed clipboard write still reported success.** The copy button did not
    await `writeText`, so a rejected write (insecure context, denied permission,
    no clipboard API) still said "Copied" and still fired the event the fox
    reacts to.
  - **Discord presence printed its status twice** on the shell boot line, both
    settings actions, and the diagnostics reason: "unavailable · unavailable ·
    Could not connect to…". Four surfaces composed that line by hand and all four
    repeated a status the detail already carried.
  - **The social card drew its type row on top of the mascot.** The layout was
    written for a corner peek on a dark square with empty space beside it; the art
    changed to a centred bust and the layout did not follow.
  - **The installer Docker matrix was failing every scenario on both libc
    variants** with `release companion not found`: the build job uploaded raw
    executables while the fixture installs from the archive.

  Security, honesty, and platform fixes from a full codebase review.

  Provider source reliability and lower cold-start waiting.

  - **AniDB:** source inventory now comes from exact per-episode `jpn`/`eng`
    evidence. The requested audio mode resolves first; optional alternate audio is
    skipped in fast mode and bounded in balanced/quality-first modes, so a slow or
    missing alternate cannot hold a playable requested stream or appear as a
    selectable source.
  - **AllAnime:** the mkissa build-140 crypto rotation is locked with independent
    known-answer vectors and exact bootstrap-header tests. Cold episode-catalog
    and crypto preparation now overlap, and baseline source adapters share a 1.5
    second inventory window so a dead mirror cannot hold already-playable peers.
    The production cold smoke kept four candidates while dropping from 12.257 to
    2.573 seconds; request retries and their individual deadlines are unchanged.
  - **Relay diagnostics:** `bun run test:relay` reads the user's existing relay
    config without modifying it, preflights `/health` through Bun itself, then
    runs the AllAnime smoke in an isolated profile. It reports only the relay
    origin, token presence, provider count, and bounded failure code; full URLs,
    URL queries, fragments, embedded credentials, and tokens are not logged.
  - **Provider ordering:** the default remains `animeProviderPriority: ["anidb"]`.
    The field is documented as ordering rather than an allowlist; registered
    AllAnime and Miruro providers remain available behind AniDB.

  Launch flags, discovery, and the queue.

  - **`-S <query>` shows its results.** The search ran, but the view and the shell
    were both chosen from a state snapshot taken before it finished, and that
    snapshot is empty by construction, so a successful search landed on the empty
    search surface and looked like the query had merely been typed for you.
  - **A search on launch now shows a loader.** The idle surface rendered the
    welcome screen regardless of search state, so the header said "searching" over
    a screen with no sign of work in flight.
  - **`-i/--id` says when it is ignored.** An id without a usable `-t`, or under
    `-a`, was dropped with a debug-only warning, so the run looked normal and the
    flag silently did nothing.
  - **`/random` and `/surprise` honour your Discover tray size** and are on the
    browse palette next to `/trending`. The tray was clamped to five picks while
    the setting's smallest option is twelve, so no configured value could ever
    take effect; a uniform shuffle also discarded the stratification that keeps
    one source from filling the tray.
  - **`/up-next` opens during playback.** The queue was reachable everywhere
    except the one activity that consumes it.
  - **`--dry-run` prints the plan instead of starting a session.** The flag was
    documented as a general launch flag and read in exactly two places
    (`--install-protocol-handler` and `rollback`), so `kunai -S "Dune" --dry-run`
    parsed it, discarded it, and mounted the full interactive shell, starting the
    session it had just promised not to. It now prints the resolved mode, surface,
    query or title, auto-pick, and any flag it will ignore, and exits before
    anything is created: no version lock, no version pruning, no database, no
    terminal probe.
  - **`--zen` no longer plays a title you did not pick.** Zen is documented as a
    bare layout, but it set `--quick`, which is not a layout flag at all; it means
    "auto-pick result #1". `kunai -S "Dune" --zen` skipped the result list and
    started playing the top hit. Zen now changes chrome only; use `--zen --quick`
    for the old behaviour.
  - **Finishing a title no longer triggers a search you did not ask for.**
    Launching with both a query and a direct target (`-S "Dune" --history`, a
    share link, `-i` with `-t`) left the query armed after the chosen title
    played, so the session bounced into a stale search when playback ended, and
    with the auto-pick index still set, under `--quick` that search immediately
    played its first hit, writing a history row and a tracker sync for a title
    nobody selected.
  - **The library footer stops advertising a key that did nothing.** `m` was
    registered for a title-control menu and shown as available; no handler read
    it, so the keystroke was typed into the filter box instead.

  Privacy hardening, and a consent bug in the installer.

  - **Diagnostics no longer leak signed-CDN tokens or your IP address.**
    Redaction judged only the parameter _name_, so anything the CDN keyed
    differently (`?q=<token>`, `?md5=<hash>`, `?ip=`, `?client_ip=`) passed
    through intact into the debug log, the diagnostics store, and the support
    bundle people paste into GitHub issues. Values are now judged too: an
    unbroken high-entropy blob is redacted, while readable values like `?q=Dune`
    survive so traces stay useful.
  - **Analytics sends a hash, never your install id.** The ping now carries
    `sha256(installId)`; the id itself never leaves your machine. The payload is
    still exactly five keys. Because the hash input changed, installs from before
    this release are counted once more.
  - **You can rotate your install id** from Settings while staying opted in. The
    new id is freshly random, so earlier pings cannot be linked to it. Disabling
    analytics still clears the id entirely.
  - **The installer no longer treats "no terminal" as a yes.** `curl … | bash` in
    CI, a container, or a sandbox would auto-answer the optional-dependency
    prompts and run `sudo apt-get/pacman/dnf install` unattended, because
    `-r /dev/tty` tests permission bits rather than a controlling terminal and a
    failed read fell through to the default. `--yes` is now the only thing that
    accepts on your behalf; a skipped step says so.
  - **`kunai` works in the next terminal you open.** The installer printed a PATH
    line and stopped, which changes nothing in your shell, so on macOS and
    Alpine, where `~/.local/bin` is not already on PATH, the install "succeeded"
    and the command was not found. It now writes your shell profile (opt out with
    `--skip-path-update`) and prints one `source` line for the current shell.
  - **Apple Silicon binaries run.** Release binaries are cross-compiled on Linux
    and therefore arrive unsigned, which arm64 macOS refuses to execute; the
    shell reports only `killed: 9`. The installer now ad-hoc signs on your Mac.
  - **The public usage page works.** `/analytics` on the docs site showed
    "not published yet" permanently while the ingest was serving real data.
  - **AllAnime survives a bad response** instead of failing the provider, and the
    relay's private-host guard covers IPv4-mapped IPv6 such as
    `::ffff:169.254.169.254`.
  - **Discord Rich Presence can no longer end your session.** A malformed frame
    from Discord reached `JSON.parse` inside the socket callback, and a throw
    there is an uncaught exception rather than a rejected promise, which Kunai
    escalates to a fatal shutdown. A cosmetic, optional integration was able to
    print a stack trace over the UI and stop playback. Unreadable frames are now
    dropped, and a frame claiming an implausible size drops the connection instead
    of buffering toward it.
  - **An unplugged drive no longer kills the session or strands the download.**
    When the download folder became unwritable or disappeared mid-session,
    preparing the output directory threw past the point where the job was claimed:
    the job stayed claimed for the rest of the run (displayed as queued, never
    startable again), and the error surfaced as an unhandled rejection, which is
    also a fatal shutdown. The job is now paused with a readable reason and picked
    up on a later attempt.
  - **Reordering Up Next is all-or-nothing.** Positions were written one row at a
    time outside a transaction, so an interruption part-way left the queue with
    duplicate positions rather than a stale-but-valid order.
  - **Anime playback stops stalling the interface between segments.** The relay
    decoded every video segment into a JavaScript string twice (once to find a
    status trailer, once to check whether the bytes were a playlist), which for a
    6 MiB segment cost about 50 ms of blocked main thread and 60 MiB of garbage,
    on the same thread that reads your keystrokes. Both checks now work on bytes.
  - **The relay's CDN allowlist is a domain check again.** The patterns matched
    any hostname _containing_ the allowed name, so a crafted stream URL could
    point the local relay at an attacker's host.
  - **The mpv control socket lives in a private directory.** It sat in the shared
    temp directory; on systems with a group-writable umask that left mpv's
    command interface reachable by another process running as the same group.
    It now uses `$XDG_RUNTIME_DIR/kunai`, falling back to an owner-only temp
    subdirectory (macOS sets no runtime dir). Windows is unaffected: it uses a
    named pipe.
  - **Links open only if they are links.** External URLs went straight to
    `xdg-open`/`open`/`explorer.exe` whatever their scheme, and a value beginning
    with `-` was read by the opener as a flag. Only `http`, `https`, and `kunai`
    URLs are opened now; anything else is still shown and copyable.

  - **Downloads:** provider stream URLs and headers are guarded before reaching
    yt-dlp (scheme check, leading-dash rejection, `--` terminator, CRLF-stripped
    headers), closing an argv option-injection path the mpv lane already blocked.
  - **Storage:** the data and cache SQLite files (plus `-wal`/`-shm`) are chmod'd
    to owner-only on every open, matching config and token handling.
  - **Windows:** every install path now installs real mpv instead of mpv.net.
    mpv.net ships `mpvnet.exe`, but Kunai probes for `mpv` and drives playback
    over mpv's IPC socket and Lua bridge, so a "successful" dependency install
    could still leave playback reporting mpv as missing.
  - **CLI:** `--jump` help says what the flag does (auto-pick the n-th search
    result) and warns on invalid values; headless download failures and rejected
    `--handoff-url` values exit nonzero.
  - **Playback:** one-shot mpv launches attach the full collected subtitle
    inventory and report the real track count; prefetched and back-navigation
    streams are re-resolved when blocked or older than five minutes instead of
    replaying a possibly expired URL.
  - **AniSkip:** the TMDB to MAL fallback is refused beyond season 1, so
    split-cour anime no longer risk wrong auto-skip windows.
  - **Docs:** the command-honesty gate counts the browse palette; user docs stop
    promising `/sync` as a typed command; the
    keybindings doc's post-playback table matches the code; provider descriptions
    state adapter roles instead of speed or "recommended" claims.

  New in this release: `kunai completion <shell>` prints a completion script for
  bash, zsh, fish, and PowerShell, covering every flag and maintenance
  subcommand. `/docs` now opens the published documentation site at
  https://kunai.kitsunekode.in instead of the GitHub tree.

- [#169](https://github.com/KitsuneKode/kunai/pull/169) [`9d94664`](https://github.com/KitsuneKode/kunai/commit/9d946648ca253965fa88c485be448e81c2a1f470) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Make shared playback targets easy to open outside an existing Kunai install.

  - Copy browser-safe, catalog-anchored HTTPS links from `/share` and mpv.
  - Add a stateless web handoff with native install guidance and no share-page analytics.
  - Accept compact checksummed share codes and render scannable HTTPS QR codes with `/share --qr`.

- [#206](https://github.com/KitsuneKode/kunai/pull/206) [`d5f25ae`](https://github.com/KitsuneKode/kunai/commit/d5f25ae6dca966237d886ba5c006fd92dfe6a175) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Persist expensive provider intermediate data across restarts.

  - Add a general `ProviderCachePort` (namespace + TTL) to the provider runtime
    context, backed by a SQLite `provider_cache` table, so a provider's expensive
    but stable intermediate data survives a restart instead of dying with the
    process.
  - Miruro's episode catalog now reads memory → persistent → network, so the cold
    Cloudflare-gated pipe call (~6–13s) is paid once per catalog per TTL rather
    than once per session.

  - The persist TTL is derived from the catalog's own air dates: a finished show
    persists for 12h, while an airing show persists until its approximate next air
    date (clamped to 2h–1 week), so a newly-aired episode is never hidden behind a
    stale cache.
  - Only a non-empty catalog is persisted; a failed or empty body is never cached.
    The cache degrades to a no-op on any store error; a broken cache slows a
    resolve, never fails it. Stream/source URLs stay in-memory and are never
    persisted.

- [#243](https://github.com/KitsuneKode/kunai/pull/243) [`a53b62d`](https://github.com/KitsuneKode/kunai/commit/a53b62d8de7db4166a54d0b60a58938b4918c52f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Warm the top anime result's episode cache during search.

  - After an anime search, Kunai warms the persistent episode cache for the single
    top anime result in the background, so the Cloudflare-gated catalog fetch
    (~6s) is already paid by the time you pick it. It is fire-and-forget: it never
    blocks, delays, or fails the search. Deduped so a title is warmed once per
    session, and limited to one gated call per search to stay gentle on the WAF.

- [#59](https://github.com/KitsuneKode/kunai/pull/59) [`15cac9e`](https://github.com/KitsuneKode/kunai/commit/15cac9e0c1dbc91c957d0b2133a515b7585803e6) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Keep the anime auto-skip and provider-relay paths working after upstream rotations.

  - AniSkip now resolves a MAL id for AniDB titles, so opening and ending skips work on the default anime provider instead of silently never firing. The lookup shares the provider package's Cloudflare-aware transport and overlaps stream resolution, so it adds no serial request to playback start.
  - AllAnime tracks the upstream `mkissa` rotation to build 119 and 7-day epochs; the previous constants failed every stream request with `AA_CRYPTO_MISSING_BUILD`.
  - A relay no longer strips the provider-auth headers (`x-build-id`, `x-aa-boot`, `x-obfuscated`, `x-session-token`) that AllAnime bootstrap and Miruro decoding depend on, which previously made every bootstrap through a relay fail with `invalid_boot_token`.
  - A Miruro request blocked by Cloudflare now names the user-owned relay workaround rather than reporting an unexplained failure.

- [`e9e7134`](https://github.com/KitsuneKode/kunai/commit/e9e7134) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Show posters on every terminal, including Windows.

  - New half-block renderer decodes JPEG/PNG in process and paints two pixels per
    cell with truecolour SGR, so posters no longer require `chafa`, which is
    effectively never installed on Windows, where posters previously never
    appeared at all.
  - Windows Terminal no longer auto-selects sixel: support only landed in 1.22 and
    the environment reports no version, so an older build rendered raw escape
    bytes. `KUNAI_IMAGE_PROTOCOL=sixel` still forces it.
  - Poster cache moved onto the shared OS cache root (`getKunaiPaths`) instead of a
    hand-rolled `$HOME/.cache`, which is not a location Windows has.
  - `KUNAI_IMAGE_PROTOCOL=half-block` forces the new renderer anywhere.

- [`4524360`](https://github.com/KitsuneKode/kunai/commit/4524360) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Playback reliability, calendar navigation, and shell responsiveness.

  - Startup source failover walks the ordered source list before hopping providers, so a dead stream retries the next source instead of looping the same one.
  - Resolve cancellation is honest end to end: abort reasons ride on the signal, late feedback from a cancelled resolve is dropped, and a stream that arrives after cancellation is never handed to mpv.
  - Every exit routes through one phased shutdown coordinator with conventional exit codes (130/143/129), quiescing services and preserving playback, config, queue, and download state before disposal.
  - Calendar navigation scrolls minimally instead of re-anchoring on every keypress, fixing the sliding rows and laggy arrows.
  - The title-control menu (`m`) opens during playback instead of rendering underneath it, and cancel stays live across the whole bootstrap and failure window.
  - The episode picker no longer collapses to a single entry when a provider listing fails or when continuing from history.
  - Miruro resolves against the working mirrors only; Videasy reorders its first-phase servers and segment-probes HLS before attesting reachability.
  - Search shows a query-aware loading skeleton, post-play artwork retries after a transient fetch failure, and quitting no longer pauses autoplay.
  - Provider fallback moves to a deliberate `Shift+F` chord so a stray keypress cannot switch providers mid-session.

- A last review pass over the release train, from real sessions:

  - **A malformed language tag can no longer take down a resolve.** `Intl.DisplayNames.of()`
    throws on anything that is not a well-formed BCP-47 tag, and several values reaching it are
    not: YouTube's `a.en` auto-caption codes, `live_chat`, and `none`, which Kunai ships as its
    own default subtitle preference. Labels now degrade instead of throwing, YouTube's dotted
    auto-caption tags resolve to the real language, and the `live_chat` metadata track is dropped
    before it can reach the picker.
  - **Setup keeps a language per media type.** Shows, Movies, Anime, and YouTube each hydrate from
    and write back to their own profile, so rerunning `/setup` no longer flattens choices made in
    Settings. `Tab`/`Shift+Tab` cycle the lane, `←`/`→` switch audio and subtitles, and `a` copies
    the active profile to all four lanes. Playback toggles start off until the recommendation is
    chosen. Accepting remaining defaults now lands on the final review screen before saving.
  - **YouTube results identify what will open.** Videos, Shorts, playlists, and channels retain
    their shape through search, filters, and the details panel. `type:short` narrows YouTube search,
    preferring backends that provide an explicit Shorts signal, while live/upcoming/post-live
    status remains a separate badge so a collection or live entry is not mistaken for a regular
    video. Backends that omit a signal remain labelled conservatively.
  - **YouTube live streams play.** mpv's ytdl hook turns each `ytdl-raw-options` entry into a bare
    `--flag` when its value is empty, so Kunai's `live-from-start=no` reached yt-dlp as
    `--live-from-start no` and `no` was read as a second URL. Live playback now joins at the live
    edge, holds a short demuxer buffer to stay there (at spawn and on every in-session
    replacement alike) and suppresses every seek that assumes a fixed position: the start
    argument, the loadfile offset, the watch-later resume prompt, and the seek that used to fire
    after an in-process reconnect.

  - **YouTube quality is no longer capped at 360p, and a PO token is actually used.** The default
    player clients now lead with `visionos`, matching yt-dlp's own default: it is the one client
    with no Proof-of-Origin requirement, and yt-dlp skips rather than attempts formats whose token
    is missing, so a token-gated client in front spent a whole failover lane on formats that were
    never going to be offered. A configured PO token now survives a restart, reaches downloads as
    well as playback, and is written in the single-prefix form yt-dlp can actually parse; before,
    it was dropped by config normalization, omitted by downloads, and malformed on the wire.
  - **A YouTube premiere says it has not started.** Opening one reports that instead of handing
    mpv a stream that cannot play yet, and rows carry view counts, humanized upload times, and
    live state.
  - **Post-play keeps its escape hatches visible.** `/analytics`, `/sync`, and diagnostics are
    available from the command palette after playback, so a stopped session can inspect telemetry,
    tracker state, or recovery details without returning to browse.
  - **A tracker sign-in can be cancelled.** Linking now runs in its own screen with visible
    progress, `esc` to cancel, and `r` to retry a failure. It previously passed a signal from a
    controller nobody held, so cancelling was impossible and the wizard waited on an unresponsive
    screen until the tracker's own deadline expired.
  - **Stopping early shows where you stopped.** The post-play bar read season progress ("3 / 10"
    after 23 seconds of an episode), and films got no bar at all. It now reads elapsed position
    over runtime for both, without a misleading percentage or a season fallback when runtime is
    unavailable.
  - **Discord presence clears when Kunai exits.** A single Discord IPC frame was allowed ten
    seconds while shutdown force-exits after four, and the clear also queued behind any update
    already in flight, so the card outlived the session. It now runs first and within the
    shutdown budget.
  - **A withdrawn release says so.** Marking one withdrawn now lists it as withdrawn on the docs
    site with the rollback command and withholds its install commands, rather than dropping it
    from the page while its detail view still offered them.
  - **AniDB understands a show's final season without guessing.** A standalone `Final Season`
    routes after the highest exact numbered sibling, while movies, split parts, spin-offs, and
    ambiguous story arcs remain excluded instead of becoming false season evidence.
  - **Advertised queue and sync commands are reachable.** `/playlist-add` and `/queue-season`
    now appear during playback and post-play, where the current title is trustworthy; `/sync`
    opens the public sync surface, and failed setup links point back to Settings → Sync rather
    than a deliberately hidden nested command.
  - **Windows install guidance names the real mpv package.** The README, npm package page, and
    platform guide use `mpv-player.mpv-CI.MSVC`, which provides the `mpv.exe` Kunai probes and
    controls, instead of the ambiguous package name that can leave only `mpvnet.exe` available.
  - **History consolidation keeps the furthest watch state.** When an opaque row and its catalog
    row resolve to the same episode, the newer identity still wins while progress, completion,
    duration, and first-watched time keep the most useful evidence from both rows.
  - **Legacy YouTube history keeps its poster while migrating.** Rekeying an older video row no
    longer drops its thumbnail from Library and Continue Watching.
  - **Installer recovery refuses unsafe staging paths.** Bash now matches the TypeScript
    installer: abandoned transactions cannot escape the cache through traversal, prefix-sharing
    siblings, or a staging-directory symlink before cleanup.
  - **Silent persistence and fallback failures are closed.** Shutdown waits for an in-flight
    settings save; failed discovery fetches are not cached as empty; absolute-numbered anime works
    in retention, cleanup, and crash resume; analytics rejects insecure overrides; relay sub-paths
    are preserved; Windows paths are measured before tightening; AniSkip survives an untimed
    IntroDB segment; unreadable config is not overwritten; and sandbox paths resolve only when used.

- Also new since 0.2.5, the last release you could install:

  - **YouTube lane.** Search, playlists and channels play through the same shell as
    everything else, with live/upcoming handling, SponsorBlock and cookie settings,
    and video watch history counted in your stats.
  - **Playback that recovers.** Persistent mpv sessions, provider fallback with
    endpoint-health diagnostics, and honest cancellation: a dead source retries
    the next one instead of looping.
  - **Share links.** `kunai://` round trips, so a title (and timestamp) can be
    handed to someone else or reopened later.
  - **Offline and downloads.** Downloaded episodes play through the same path as
    streamed ones, so resume, subtitles and history behave identically.
  - **New surfaces.** Up Next queue, playlists, notifications, release calendar and
    a details sheet, plus a reworked settings shell.
  - **Native installer.** Self-contained binaries with a versioned layout and
    channel-aware `kunai upgrade` / `kunai uninstall`.

### Patch Changes

- [#250](https://github.com/KitsuneKode/kunai/pull/250) [`87408d9`](https://github.com/KitsuneKode/kunai/commit/87408d95d188fd0ea72d8f8579d67828ffba2fde) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Retire the dead Videasy seed mirror and cover every production provider in the live matrix. `api.wingsdatabase.com` is NXDOMAIN on public resolvers and could never win the seed race, so it only spent a request slot and then occupied the host penalty box after every cold resolve. The live matrix now exercises all seven registered providers, including the default anime lane, which it previously skipped.

- [#251](https://github.com/KitsuneKode/kunai/pull/251) [`ed39d07`](https://github.com/KitsuneKode/kunai/commit/ed39d07dcdbe5ce5572faaefaa3cd229a85004ef) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Give the Discord presence card a play button distinct from the catalog link. For a movie, or an anime known only by an AniList id, the poster, title, state row, and single button all resolved to one identical URL, and the play target was reachable only as presence text. Presence now leads with **Play on Kunai** over the https web-share route, and links the state row only when the episode page is a different destination.

- [#256](https://github.com/KitsuneKode/kunai/pull/256) [`2e7f4d9`](https://github.com/KitsuneKode/kunai/commit/2e7f4d946df82285789c8ca94309240734baf3d9) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Make `kunai diagnostics recent` readable in a terminal. A new `pretty` format groups events under a date heading, prints each session id once per run, and renders context as `key=value`. It is the default only when stdout is a terminal, so a pipe or redirect still receives `jsonl`. Colour follows the terminal and respects `NO_COLOR` and `--no-color`.

- [#246](https://github.com/KitsuneKode/kunai/pull/246) [`443111a`](https://github.com/KitsuneKode/kunai/commit/443111a7fccb49b58449c9feb953f520bdcd7694) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Reject untrusted or downgraded HLS relay redirects before requesting them, and bound yt-dlp streaming output.

- [#247](https://github.com/KitsuneKode/kunai/pull/247) [`1523ec7`](https://github.com/KitsuneKode/kunai/commit/1523ec7b77dff4657abee917f962f625b17b3c62) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Bound GitHub and npm update-metadata requests to 15 seconds, use the injected request path for every install channel, and reject malformed registry versions.

- [#178](https://github.com/KitsuneKode/kunai/pull/178) [`db71c33`](https://github.com/KitsuneKode/kunai/commit/db71c332a13eba5081dd877951e784b6bd44b3ed) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Preserve exact provider-native anime episode identities from catalog selection through playback, caching, downloads, and offline recovery.

  - Keep Kunai's episode picker 1-based while resolving AllAnime episode zero, OVA, and special labels with their exact provider values.
  - Prevent cache, selection, prefetch, dead-stream, download, and offline-library state from aliasing different provider episodes at the same UI position.
  - Preserve existing numeric fallback behavior for legacy downloads and selections that predate provider-native episode identity storage.

- [#235](https://github.com/KitsuneKode/kunai/pull/235) [`1ee8d09`](https://github.com/KitsuneKode/kunai/commit/1ee8d09e3e3dee98d06f89334f816587352102e1) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Rebuild first-run setup as seven framed slides that write what they ask for: every control starts from your current configuration, so rerunning `/setup` no longer disconnects linked AniList or TMDB accounts or rewinds preferences to factory defaults; the language choice reaches anime, shows, films, and YouTube alike; `[s]` applies the slide's recommendation instead of committing whatever the cursor sat on; leaving asks before discarding answers and re-offers setup next launch if you left on the first slide; and tracker sync is only marked enabled once the browser handoff actually succeeds. The usage-ping slide stays recommended and pre-selected, and remains impossible to enable by skipping, accepting all defaults, or stepping onto the slide and back off it.

- [#180](https://github.com/KitsuneKode/kunai/pull/180) [`91cca8a`](https://github.com/KitsuneKode/kunai/commit/91cca8adface511dc5b5033fabd3e1b9aa78af6e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Serialize native installer activation across the in-process updater and the Bash and PowerShell installers, preserving launcher and manifest consistency during concurrent upgrades and recovery failures.

- [#184](https://github.com/KitsuneKode/kunai/pull/184) [`a20020b`](https://github.com/KitsuneKode/kunai/commit/a20020b1f8469b21aa55798623b31dbf55baad85) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Download verified platform archives for native self-updates, safely extract one bounded executable in-process, and preserve rollback-compatible provenance while migrating schema-1 install manifests.

- [#204](https://github.com/KitsuneKode/kunai/pull/204) [`3b9207d`](https://github.com/KitsuneKode/kunai/commit/3b9207d7ad16f26ba9114d7eb28bf453eb1c5521) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Install verified compressed native release assets from Bash and PowerShell, reject unsafe or oversized archive contents, and retain a 404/410-only fallback for older raw releases.

- [#181](https://github.com/KitsuneKode/kunai/pull/181) [`501f83f`](https://github.com/KitsuneKode/kunai/commit/501f83f28852c0f62c4341554baaa742271a222d) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Redact standalone opaque credential values from diagnostics even when an upstream field uses an unrecognized name.

- [#163](https://github.com/KitsuneKode/kunai/pull/163) [`5dbd508`](https://github.com/KitsuneKode/kunai/commit/5dbd50898f1cfb83321cf16827eb35f492754ba4) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Keep unexpected background download-queue failures inside the download
  subsystem so they cannot terminate playback.

- [#210](https://github.com/KitsuneKode/kunai/pull/210) [`ea96a00`](https://github.com/KitsuneKode/kunai/commit/ea96a00) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - YouTube plays at the quality you chose on the persistent player path. The format selector was set on mpv's `ytdl` option, which is a yes/no flag; mpv answered `unsupported format for accessing property` and dropped it, so the ceiling silently never applied while the spawn path honoured it. The two player paths now agree.

- [#211](https://github.com/KitsuneKode/kunai/pull/211) [`b9962fd0`](https://github.com/KitsuneKode/kunai/commit/b9962fd0) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Tracker credentials are private on Windows and survive a power cut everywhere. The owner-only permission was applied under a POSIX-only branch, so on Windows `sync-tokens.json` and `config.json` kept whatever `%APPDATA%` inherited; they now get an inheritance-free, user-only ACL. Neither file was ever flushed either, so an atomic rename could reach the journal while the data sat in the page cache; a power loss left a correctly named, empty config. Both are now flushed before the rename and the directory entry after it.

- [#156](https://github.com/KitsuneKode/kunai/pull/156) [`049d18d`](https://github.com/KitsuneKode/kunai/commit/049d18d) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - `-i/--id` no longer leaves a placeholder title in your history, and a partial write can no longer erase external ids that were already resolved. Continue-watching rows keep the identity they were saved with.

- [#123](https://github.com/KitsuneKode/kunai/pull/123) [`88d35be`](https://github.com/KitsuneKode/kunai/commit/88d35be) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - A malformed Discord IPC frame can no longer end your session. Rich Presence is optional, but a bad frame from the socket could terminate playback or grow memory without a bound; the frame reader is now contained and bounded, and a presence failure degrades to no presence instead of taking the player with it.

- [#202](https://github.com/KitsuneKode/kunai/pull/202) [`c1d52f3`](https://github.com/KitsuneKode/kunai/commit/c1d52f3) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Choosing a title shows the loader while it resolves, instead of a still screen that looked like nothing had happened.

- [#40](https://github.com/KitsuneKode/kunai/pull/40) [`135517c`](https://github.com/KitsuneKode/kunai/commit/135517c2e1fe8225c501f4246fec41884233ce43) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - AllAnime now reports a captcha-gated stream request as a blocked, non-retryable failure naming the relay workaround, instead of silently returning no streams next to a full episode list. It is also demoted out of the automatic anime fallback lane while staying manually selectable.

- [#58](https://github.com/KitsuneKode/kunai/pull/58) [`4186bf2`](https://github.com/KitsuneKode/kunai/commit/4186bf2d85a6b3e70cba03ad404b62a9b588af2f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Keep anime films in the anime profile while preserving their movie structure through history, downloads, and offline playback. Unknown one-shot anime formats now stay episodic until their episode count is known, and HTML cleanup cannot turn encoded markup back into tags.

- [#26](https://github.com/KitsuneKode/kunai/pull/26) [`0fc67a3`](https://github.com/KitsuneKode/kunai/commit/0fc67a37bdb1536039e80e68df8b884e9038bf6e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Repair the default AniDB anime route across current browse parsing, provider-native identity, season and absolute-episode routing, and production-derived release signoff.

- [#33](https://github.com/KitsuneKode/kunai/pull/33) [`0c3c735`](https://github.com/KitsuneKode/kunai/commit/0c3c7357d85b640f4c962035a2f04bff544f940b) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Report `curl` in `kunai doctor` and setup. AniDB is the default anime provider and needs a curl (plain or curl-impersonate) to get past Cloudflare, so its absence could previously make anime search return nothing with no diagnostic anywhere.

- [#28](https://github.com/KitsuneKode/kunai/pull/28) [`0f20cf4`](https://github.com/KitsuneKode/kunai/commit/0f20cf463940aac27821da836d3a11b3358da336) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Present movie, series, anime, and video positions consistently; persist movie downloads as title-level jobs; and keep download and calendar surfaces responsive through width, poster, loading, retry, and cancellation changes.

- [#58](https://github.com/KitsuneKode/kunai/pull/58) [`4186bf2`](https://github.com/KitsuneKode/kunai/commit/4186bf2d85a6b3e70cba03ad404b62a9b588af2f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Make anonymous usage analytics explicit opt-in. Setup now defaults to off, Settings can enable or disable collection, and disabling removes the local install identifier.

  ### Privacy
  - Do not send analytics before consent, without an interactive terminal, or when DNT or CI blocks it.
  - Send only to the Kunai-owned HTTPS endpoint after explicit consent; reject insecure overrides
    without falling back to the default.

- [#27](https://github.com/KitsuneKode/kunai/pull/27) [`35aa301`](https://github.com/KitsuneKode/kunai/commit/35aa301b78b79eca17c16c697d139756f0394da1) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Recover active playback from transient buffer, stall, and seek states while rejecting stale mpv cycle events and presence updates.

- [#38](https://github.com/KitsuneKode/kunai/pull/38) [`3bf6d33`](https://github.com/KitsuneKode/kunai/commit/3bf6d33054d72cd0fe2b19875099dc2cc746b64f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Make Miruro resolution evidence truthful: stream reachability is attested only from an explicit probe, AniList identity is parsed once and strictly, the server try order has a single authority, every pipe decode stage raises its own redacted failure code, and subtitle format is inferred from evidence instead of defaulting to SRT.

- [#35](https://github.com/KitsuneKode/kunai/pull/35) [`099e040`](https://github.com/KitsuneKode/kunai/commit/099e0409281363bd3cce3e2a347cfc38664fa537) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Route every poster through one bounded Bun-native preparation seam, add iTerm2/VS Code inline images, and remove the chafa and ImageMagick runtime requirements. Posters now need nothing installed on any supported terminal.

- [#42](https://github.com/KitsuneKode/kunai/pull/42) [`05e97ee`](https://github.com/KitsuneKode/kunai/commit/05e97eed95991172b2ef33bfe6a9cf8f3e85dc20) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Recognize Bun connection failures as offline, keep confirmed offline state until a successful request, and return failed searches with visible retry and offline-library guidance instead of silently replaying them.

- [#41](https://github.com/KitsuneKode/kunai/pull/41) [`68b0a5f`](https://github.com/KitsuneKode/kunai/commit/68b0a5f45ebf349a342c3b7cd4643e98c48ef6f8) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Keep verified offline downloads on their trusted local media and subtitle paths, without provider recovery or remote playback metadata requests, and harden cancellation and reconnect handling around the mpv handoff.

- [#62](https://github.com/KitsuneKode/kunai/pull/62) [`6a952d8`](https://github.com/KitsuneKode/kunai/commit/6a952d8044288f5ff58bebf269d3e609369f1506) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Make the shell's own surfaces reachable and readable at the terminal sizes people actually use.

  - `/analytics` and `/presence` answered "no matching commands" from the resume and starting-point pickers while the footer still advertised `[/] commands`. Both govern data leaving the machine, so being told they do not exist was the wrong answer. Picker command sets now come from one registry context instead of three hand-written arrays that had drifted apart.
  - The Settings section tabs were unreadable at 80 columns: twelve names were squeezed into two-character stumps that wrapped onto a second line, hiding which sections exist. The strip now scrolls around the active section, which is always shown in full, with `‹`/`›` marking what is off-screen.

- [#58](https://github.com/KitsuneKode/kunai/pull/58) [`4186bf2`](https://github.com/KitsuneKode/kunai/commit/4186bf2d85a6b3e70cba03ad404b62a9b588af2f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Rebuild tracker sync on a generation-safe SQLite outbox with typed tracker
  identities and idempotent desired-state writes, so a redelivery converges
  instead of toggling and a late completion cannot overwrite newer intent.

  AniList now connects with no configuration at all: the implicit grant needs no
  client secret, so Kunai ships an application id and nothing else. Delivery is
  paced against AniList's published rate-limit headers, and a `429` defers the
  whole batch for that tracker using the server's own wait rather than retrying
  into it. Sync can be paused for a while (distinct from turning a tracker off),
  with work still queueing while paused.

  Favourites and watchlist now reach the right tracker. A list change carries the
  title's catalogue ids instead of dropping them, and AniList is resolved from an
  explicit id rather than from the lane a row arrived through; anime almost always
  arrives as a TMDB-typed `series`, so the old lane check rejected the very titles
  it existed to route while TMDB accepted them. Favouriting an anime wrote to TMDB
  and never to AniList; more often it queued nothing at all and still reported
  success. A title no tracker can address now says so instead of looking identical
  to one that synced, and AniList takes precedence over TMDB when both resolve, so
  one keypress files one title in one account.

  Every TMDB write was rejected as unauthenticated: the adapter sent the v3 API key
  as a bearer token and invented an `X-Session-Id` header, then addressed the
  account by username. Auth moves to the query string TMDB v3 documents, the
  numeric account id addresses the account, and an identity stored under the old
  shape is repaired on next start rather than needing a reconnect.

  Fixes several silent failures: removing a title from a watchlist reported
  success when the lookup had actually been rejected; `ToggleFavourite` could fire
  after an unreadable lookup, turning a redelivery into a flip-flop; TMDB's
  "push watched" removed titles from the watchlist; validation errors retried
  forever instead of dead-lettering; and an offline start silently unlinked a
  connected AniList account. Permanently undeliverable changes are now reported on
  the sync page, which previously read "up to date" while they sat there.

  List membership is a set again: `(list_id, title_id)` is unique, so adding a
  title twice keeps one row instead of two invisible ones, and the membership check
  gets a covering index. Existing duplicates collapse onto the earliest row.

  In the shell, the favourite mark moves to its own accent-tinted column on the
  right; prefixed into the title, it took the title's colour and pushed every
  favourited row a glyph out of alignment. A toggle now reports which way it
  went, and where it synced, instead of "Updated favourites" for both directions.
  Favourites reach the screens where you actually spend time: `l` toggles during
  loading and playback, and the playing rail and post-play panel both show the
  mark. The details panel gained a Favourite line beside Watchlist, which had
  been describing one half of a pair.

  Connecting TMDB no longer hangs when the API is unreachable. Artwork and
  metadata try a mirror before going direct, so they can work on a network where
  account linking cannot; linking must be direct, because a request token and
  session id are account credentials. That now fails in seconds with an
  explanation instead of stalling forever with no output.

  Sync gains a settings page (the first reachable Connect surface) with a status
  badge in the root crumb. It is marked experimental: the delivery path is covered
  by tests but has not yet been verified against a live tracker account.

- [#39](https://github.com/KitsuneKode/kunai/pull/39) [`8a07e00`](https://github.com/KitsuneKode/kunai/commit/8a07e00812b3ecf073f87b38d2eb9759db028025) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Harden Videasy's active path: TMDB identity must be a complete positive decimal, the selected-route cache policy has a single owner instead of being silently rebuilt, and Wings seed transport state is bounded. Cancelling a playback no longer marks both Wings hosts unhealthy for five minutes.

- [`4cd84c9`](https://github.com/KitsuneKode/kunai/commit/4cd84c9) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Harden installers and release asset completion checks.

  - `install.sh` / `install.ps1` `--dry-run` / `-DryRun` compute paths without creating directories.
  - Empty or incomplete release assets fail with specific messages and npm / Bun / source / pinned-version recovery guidance.
  - GitHub Releases require all eight binaries plus `SHA256SUMS` (`fail_on_unmatched_files`, post-upload contract assertion).

- [`545477f`](https://github.com/KitsuneKode/kunai/commit/545477f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Ship the npm postinstall registration hook in the published tarball and verify a clean global install, update check, and package-manager uninstall.

- Ship the npm package as a minimal Node launcher with exact-version optional
  platform binaries, and preserve the correct npm or Bun managed-install
  ownership in the compiled CLI.

## 0.2.5

### Patch Changes

- Continuous play (Up Next), offline parity, smarter anime classification, a rebuilt calendar, and a long tail of UX fixes.
  - **Continuous play (Up Next).** Auto-continue into the next episode → your queue → a recommendation when caught up (cancelable countdown). `/queue` opens the Up Next panel; reorder queued items (move up/down); save the queue as a playlist; import/export.
  - **Offline parity.** Downloaded episodes now play through the _same_ path as online: full resume **offer** (not a forced seek), auto-skip, OSD, track control, autoplay into the next downloaded episode, and history.
  - **Smarter anime.** Deterministic TMDB anime classifier (research-validated) tags results as _Anime_; it is authoritative for the persisted content kind, so an anime watched via a series provider is still classified as anime. Fix a wrong label any time with `/mark-anime` · `/mark-series`.
  - **Rebuilt calendar.** Rolling ±7-day schedule (past week + upcoming), type tabs (All/Anime/Series/Movies/Tracked), per-day navigation, `/anime-calendar` and `/series-calendar` shortcuts, boxed day chips with a distinct _today_ highlight, and aligned columns that no longer shift on long titles.
  - **Share links.** `/share` copies a catalog-anchored `kunai://` URL for the current title; `/watch` opens a `kunai://` link from your clipboard.
  - **CLI surface.** `--help` / `--version` are first-class; Up Next panel, two-pane tracks panel, and `/audio` + `/subtitles` deep-links; settings persist on change (no Ctrl+S); destructive rows are red.
  - **Downloads.** Parallel N-worker pool (`maxConcurrentDownloads`, default 3, 1–5); runaway RAM and orphaned `yt-dlp` are fixed (bounded fragment buffering, SIGKILL children on exit, socket timeout); partial-download badges (`↓ n/total`); pause-on-quit + auto-resume on return.
  - **Calendar polish.** Chronological day strip, no phantom "Nothing on schedule" days, enter-at-today navigation, no layout shift on long titles, ±7-day clamp.
  - **Classification fix.** Content-derived kind on the write path (drama-on-anime-provider no longer labeled anime).
  - **Progress fix.** Episode progress and series progress are now separate; finishing one episode no longer mislabels a whole series "Completed"; `unknown` release state → Continue, not falsely Completed.
  - **Library fix.** Offline episodes ordered by season/episode, not download time.
  - **Playback fix.** Failed-to-start stream no longer pauses autoplay; single-season episode-list escape no longer loops.
  - **Presence fix.** Discord shows a real progress bar only when duration is known.
  - **Config fix.** An explicit `vidking` provider choice now persists (was reverted every load).
  - **AllManga fix.** Correct thumbnail CDN; ak-only fallback capped at 4s; next-episode prefetch no longer voided by a `startupPriority` mismatch.
  - **Performance.** App-shell list passes combined; independent cleanup + recommendation profiling parallelized; duplicate history fetch removed; O(n) offline-status grouping; trimmed preview/calendar model work.

## 0.2.4

### Patch Changes

- Shell UX overhaul: honest history buckets, smarter downloads, faceted filters, and a disciplined semantic color pass across every surface.
  - History now classifies every title through a single source of truth into honest **Continue / Completed / New** buckets, so a half-watched show no longer hides under "new" and a finished one no longer nags you to continue.
  - Downloads gained a quality ceiling so you can cap resolution, HLS retries are more resilient to flaky segment fetches, and the download sheet reads more clearly about what is being fetched and why.
  - `/filters` now uses website-style faceted category chips, making it obvious which facets are active and how to clear them.
  - The source/server picker labels each server row with the audio language behind a flag, matching the web-style Servers tab so dub/sub choices read at a glance.
  - Applied a consistent semantic tone pass: shared 3-role footer color hierarchy, de-noised headers, browse rows tinted by content kind (anime / series / movie), split info vs. warning tones on the loading/dependency screen, and unified tone colors across overlays, history, and details.
  - Rebuilt the details overlay around a compact model with an inline renderer, replacing the previous sparse, spam-prone layout, and added a terminal-portable `Ctrl+O` details shortcut while dropping the advertised-but-broken `Shift+Enter`.
  - Fixed autoplay correctness: switching provider, source, or quality (and recovery) no longer pauses an autoplay chain.
  - Polished mpv resume OSD (real newline events instead of overflow, a smaller card, rose brand accent) and tightened the palette by dropping empty scroll-placeholder lines and dead top margin.
  - Fixed the calendar: the left column shows real clock time while the countdown stays in the status column, and structured-item view detection restores the day strip, type tabs, and per-kind colors.

## 0.2.3

### Patch Changes

- Unify the release calendar across content kinds and refresh the design tokens.
  - `/calendar` now loads anime, series, and movies into one content-kind–aware window instead of only the active mode, with a new TMDB movie-release source. Rows carry a single structured `CalendarItem` (content kind, release precision, release status, provider-confirmed, and an explicit reason a row is shown), so the renderer no longer reconstructs meaning by parsing display strings. Honest release semantics are preserved: a date-only release dated today stays upcoming until the day is strictly past, and an unknown date never renders as confirmed. Anime, series, and movie rows now read at a glance via per-kind color.
  - Redesigned the CLI color tokens ("Ember Dusk"): a near-neutral warm-ink surface ramp with visible elevation, rose reserved for brand/focus/selection, dedicated amber `warn` and cool `info` tokens, and a distinct content triad (anime orchid, series teal, movie gold) so every signal is its own hue.
  - Fixed a command-palette correctness bug: pressing Enter now always runs the highlighted row instead of an exact-alias shortcut that could diverge from the visible selection.

## 0.2.2

### Patch Changes

- Harden direct-provider playback by restoring Miruro in the active anime route, improving VidKing/Videasy session handling, and making loading/post-play controls expose autoplay, autoskip, and source controls consistently.

## 0.2.1

### Patch Changes

- [`f4a19bd`](https://github.com/KitsuneKode/kunai/commit/f4a19bd52f7ca655fe320204d1c988ca1ad7a213) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Polish post-playback action rows so shortcut hints render as stable bracketed key labels instead of loose trailing letters, and make the stopped-early replay action match the actual available control.

## 0.2.0

### Minor Changes

- [`21b89ec`](https://github.com/KitsuneKode/kunai/commit/21b89ec21235b8934253296e1fbce9e66a3ec81e) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Kunai 0.2.0 is the beta-shell release. It bundles the large runtime, playback, provider, offline, diagnostics, and docs work landed since 0.1.4, with release notes written from the current codebase instead of plan shorthand.

  **Playback, recovery, and mpv**

  - Added the persistent mpv runtime path with IPC-backed controls, Lua bridge wiring, episode navigation from the player window, in-process reconnects, subtitle/audio/source updates, and clearer teardown so autoplay chains do not repeatedly respawn mpv.
  - Added typed playback phases and user-facing playback problem state: preparing provider, waiting for player, active playback, did-not-start, failed, post-playback, recovery, replay, fallback, and stop-after-current now flow through explicit state instead of scattered copy.
  - Added dead-stream and preflight safeguards: stalled/dead playback is detected separately from slow-but-healthy playback, suspected dead cached URLs are invalidated, retry/fallback decisions are bounded, and local/offline failures no longer poison provider health.
  - Added `/recover`, `/recompute`, `/fallback`, `/tracks`, `/source`, `/quality`, `/next`, `/previous`, autoplay/autoskip toggles, and stop-after-current into the stable active-playback and post-playback command surfaces with availability reasons instead of dead commands.
  - Added a unified tracks panel and capability model for source, quality, audio, hardsub, and subtitles. Single-option sections render as facts, switchable alternatives stay selectable, and failed/current tracks are shown without enabling dead choices.
  - Added source/quality picker routing from already-resolved provider inventory, preserving provider source intent across cache, prefetch, retry, provider switching, and download enqueue.
  - Added next-episode prefetch and startup policy plumbing so playback can prepare useful post-play actions without delaying the visible shell. Next/auto-next no longer stalls on a stale loading overlay.
  - Fixed movie playback identity: movies no longer accidentally render as series, no longer carry season/episode state, use movie language profiles, and offer resume/restart instead of always starting at 0.
  - Added playable-ref and content-kind domain helpers so title type wins over shell mode for playback, status crumbs, episode labels, and handoff behavior.
  - Improved autoskip/timing wiring with provider-native timing metadata, IntroDB/AniSkip context, startup diagnostics, and clearer skip/autoplay state in the live playback surface.

  **Provider engine and stream inventory**

  - Added the provider-cycle engine and provider-cycle contracts in shared packages, with bounded retries, cancellation handling, network-offline classification, retryable/non-retryable failure taxonomy, and fallback decisions.
  - Added provider metadata v2 across types, schemas, providers, app adapters, and history so native ids, release metadata, artwork, audio/subtitle language evidence, source labels, and seek-thumbnail evidence survive provider-to-UI boundaries.
  - Added normalized source inventory helpers, provider inventory facade, startup selection helpers, and variant tree utilities so VidKing, Rivestream, Miruro, and AllManga expose comparable source/stream/subtitle/quality facts.
  - Hardened VidKing with source flavors, source ids, evidence fixtures, lazy source probing, direct payload filtering, fallback source cycling, blocked-host fixtures, and deterministic phase-A/phase-B flavor ordering.
  - Hardened Rivestream and Miruro with provider service caching, ready-order startup selection, source inventory normalization, seek-thumbnail evidence, parse/network failure fixtures, and fallback behavior for discovery failures.
  - Hardened AllManga with ani-cli parity-focused API behavior, Ak fallback handling, source-family separation, startup priority handling, deferred Ak DASH materialization, language evidence, and result-cache keys that include startup priority.
  - Added provider attempt timelines, title-provider health, provider-health evidence, source-inventory cache invalidation, resolve work ledgers, and cache decision reporting so diagnostics can explain why a provider was selected, skipped, retried, or marked down.
  - Added live provider matrix smoke coverage and richer fixture suites for direct providers, negative cases, language normalization, source presentation, startup selection, and m3u8 variant extraction.

  **Shell, Sakura design system, and shortcuts**

  - Migrated the CLI shell to the Sakura semantic palette and primitive kit: selection rows, tab/segmented controls, switches, progress bars, heatmaps, context cards, preview rails, action lists, state blocks, headers, and responsive layout helpers are now shared instead of duplicated.
  - Rebuilt the launch, loading, active playback, post-playback, browse idle, search/details, discover, calendar, history, library, downloads, setup, diagnostics, settings, help, and picker surfaces around calmer hierarchy and fewer bordered/card-heavy layouts.
  - Added a keybinding registry as the source of truth for help and stable footer hints. Help no longer drifts from runtime shortcuts, browse hotkeys no longer hijack the search input, command palette rows are width-aware, and footer keys use consistent glyph/label treatment.
  - Added zen mode and `--zen` support with single-column behavior across browse, library, downloads, and offline shelves.
  - Added viewport policy and resize blocking for terminals that are too narrow, plus more stable medium/wide/narrow layout snapshots for the shell surfaces.
  - Improved browse and discover with focus zones, filter chips, per-section discovery rails, rerollable discovery sections, typed empty states, preview rails, artwork, and safer command-palette overlay behavior.
  - Improved calendar with day strip navigation, type tabs, release-state copy, cached schedule rows, airing-vs-available separation, and row widths that avoid overlap.
  - Improved post-playback with four-state post-play modeling, queue-aware Up Next, clean replay/episode/search/fallback actions, title detail artwork, next-episode stills, and caught-up recommendation behavior.
  - Improved history and continue watching with grouped rows, progress bars, poster fallback blocks, continue/restart actions, new-episode labels, mark-as-watched, and stable row selection.

  **Lists, queue, sync, attention, and stats**

  - Added list, watchlist, favorites, playlist, queue, stats, and sync service/repository foundations with command-palette workflows and shell panels.
  - Added durable queue recovery and queue restore behavior that explicitly moves pending items without autoplaying them.
  - Added queue planning, queueable post-playback recommendations, playlist import/export, playlist projection, and safe media identity contracts that avoid storing raw stream URLs in durable exports.
  - Added local stats and streak UI, watch-kind filters, heatmaps, share-card formatting, status crumb badges, weekly digest/sync health indicators, and streak milestone/at-risk surfaces.
  - Added notification/attention foundations: notification inbox, action router, actionable release/download/queue notices, followed-title and refresh-budget services, and release availability rules that do not equate aired with playable.
  - Added sync service seams for AniList/TMDB, sync token storage via atomic secret JSON, protocol handoff registration, and safe handoff URL parsing for local actions.

  **Continuation, history, release calendar, and catalog data**

  - Added canonical HistoryProgress usage through offline shelves, resume-from-history, episode pickers, cleanup, runway planning, and continuation services; retired lossy/dead JSON history/cache implementations where the SQLite path is now authoritative.
  - Added continuation read models and Netflix-style anchoring: caught-up/continue decisions anchor on the most-recent episode, finished older episodes do not make ongoing series look complete, and movies are handled separately from episodic chains.
  - Added release reconciliation and schedule progress caching: AniList sequel/cross-cour detection, TMDB later-season detection, new-season signals, release progress cache, date-only release boundaries, and background reconciliation services.
  - Added title detail services for season/episode summaries, episode thumbnails, poster/still sizing, provider-native release badges, and non-blocking warm-cache peeks.
  - Added browse result enrichment for watched/downloaded/local/next-release/provider metadata without unnecessary provider calls.

  **Offline downloads and local library**

  - Added durable download queue behavior with storage admission, per-job destination overrides, media-server friendly output paths, progress parsing, retries, pause/abort semantics, repair sweeps, and startup recovery.
  - Added download artifact states that distinguish completed video from expected/optional sidecar problems. Subtitle/artwork sidecars can be repaired without redownloading a valid video.
  - Added offline asset manifests, offline title policies, offline maintenance jobs, runway planning, capacity bounds, and local-only continuation behavior so offline mode does not silently fall back to provider calls.
  - Added hardsub/subtitle language preservation, selected source/stream/quality metadata on enqueue, fresh stream re-resolution before download processing, and provider source intent preservation across downloads.
  - Removed `ffmpeg` from the active runtime dependency path for this release. Kunai no longer spawns `ffmpeg` for local video thumbnails; offline artwork uses cached poster assets when available, and `ffprobe` remains optional for post-download validation.
  - Updated installer, setup copy, root README, package README, user docs, and release docs so `mpv` is the required playback dependency, `yt-dlp` gates downloads, `ffprobe` is optional validation, and `ffmpeg` is not presented as needed for normal Kunai use.

  **Diagnostics, support bundles, and runtime feedback**

  - Added correlated diagnostic events, operation taxonomy, background task diagnostics, runtime health summaries, memory trend reporting, resolve work evidence, provider selection decisions, playback startup timelines, and redacted support bundle fields.
  - Added `--debug-session`, safer `/export-diagnostics` and `/report-issue` flows, redaction boundary tests, and diagnostics panels that group state into scannable verdict sections.
  - Added runtime memory and mpv child-process feedback where the platform exposes it, plus docs explaining what is measured and when values can be unavailable.
  - Added redaction scope documentation and support-bundle privacy handling so provider/cache/source evidence is useful without leaking stream URLs or local secrets.

  **Docs, package, and CI/release readiness**

  - Added the docs app, public user/developer docs, docs home page, docs search route, install/update docs, command/shortcut docs, playback/offline/diagnostics/runtime feedback docs, and docs maintenance guidance.
  - Fixed the docs CI build by narrowing Fumadocs to the public `docs/users` and `docs/developer` trees. Internal `docs/superpowers` plans/specs remain repository context, not public MDX pages requiring published frontmatter.
  - Added CI coverage for docs build and package check, release dry-run installer guidance, package README updates, and a generated 0.2.0 changeset path.
  - Updated release verification around `bun run ci`, `bun run build`, `bun run build:docs`, `bun run pkg:check`, and `bun run release:dry-run`.
  - Added and expanded tests across app-shell snapshots, playback services, provider contracts, storage repositories, download/offline behavior, diagnostics, catalog/release reconciliation, sync/list/queue/stats services, and docs rendering.

## 0.1.4

### Patch Changes

- Ship the production-readiness playback and diagnostics pass.

  Highlights:

  - Route playback recovery through a shared policy so guided, manual, and fallback-first modes behave predictably.
  - Detect slow-but-still-healthy playback separately from dead streams, avoiding premature provider cycling while keeping refresh/fallback actions available.
  - Make provider fallback smarter by filtering incompatible media kinds, skipping known-down providers automatically, and allowing explicit provider selections to try once.
  - Improve cache safety with shorter stale windows, stale health validation, abortable health checks, provider validation for prefetched streams, and better prefetch handoff.
  - Add network-aware offline suggestions that avoid blaming providers for local connectivity problems.
  - Add recovery mode settings, redacted diagnostics export/report issue drafts, and `--debug-session` for developer repro traces and breakpoint workflows.
  - Cache downloaded poster artwork locally with deduped in-flight work so offline library previews preserve the online feel without hidden network work.
  - Add deterministic provider/player harness coverage and document opt-in live provider smoke checks.
  - Polish command/browse picker behavior, fuzzy ranking, aliases, command highlight styling, and responsive poster previews.

## 0.1.3

### Patch Changes

- [`a88659d`](https://github.com/KitsuneKode/kunai/commit/a88659d843251c6fe2a87cffb213dc0670dd6d7f) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Improve the terminal UX around discovery, offline watching, playback recovery, diagnostics, and minimal startup flows.

  Discovery now preserves artwork on release-calendar entries, expands anime `/calendar` into a cached 7-day AniList airing window with day headers, time columns, episode badges, popularity/score metadata, and provider-backed playback mapping, exposes discover/offline/download/filter commands from browse, adds `--discover`, and makes `/random` / `/surprise` use a cached randomized catalog pool instead of only reshuffling trending picks. Search also has guided filter chips, including local/downloaded/watched/release/provider chips, so richer queries can be built without blocking result browsing.

  Offline mode now behaves more like a local library: rows are grouped by title, show clearer shelf metadata, include local availability in search context, expose queue/online handoff actions, support title-level integrity/repair/delete/protect actions, persist poster and IntroDB/AniSkip timing metadata for downloads, cache best-effort poster artwork for local previews, and work with the new `--zen --offline` minimal shelf flow.

  Local and online playback now share a clearer source-selection boundary: offline rows never trigger provider resolution implicitly, cached local browse filters can narrow already-loaded results by downloaded/watched/release/provider facts without extra provider calls, `--continue` and history launches record exact ready local matches without hijacking the online flow, broken local artifacts surface repair guidance, and downloaded playback follows the same autoskip settings as streamed playback.

  Playback and diagnostics are clearer: provider fallback attempts are recorded as a bounded timeline, active playback now shows the exact provider identity, recover is described as a stream refresh/resume action, replay/restart is kept as a true start-from-beginning action, suspected dead-stream EOFs invalidate cached URLs and refresh the source instead of looping on stale cache, anime caught-up screens fall back to discover recommendations instead of TMDB-only title recommendations, long picker selections are clamped and highlighted consistently after result changes, next-episode prefetch now starts near known credits timing when available, command palette rows are width-aware, details panels use cleaner selection/local/details/synopsis/availability sections, diagnostics/report exports are pruned, smoke-test recipes are available from Diagnostics, and loading status copy no longer presents healthy subtitle attachment or provider retry progress as an error.

  Release documentation now includes a feature tour, expanded onboarding/playback/offline guidance, and VHS demo scripts for onboarding, discovery, offline, diagnostics, and launch-story capture.

## 0.1.2

### Patch Changes

- [`2347594`](https://github.com/KitsuneKode/kunai/commit/234759479d579ceb18f3b7454af61412c53f4a91) Thanks [@KitsuneKode](https://github.com/KitsuneKode)! - Stabilize Discord Rich Presence on Bun by routing RPC over a lightweight Node IPC bridge, and improve settings UX with explicit status plus connect/reconnect behavior.
