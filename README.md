<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset=".reference/design/brand/readme-banner.webp" />
  <img src=".reference/design/brand/readme-loop.webp" alt="Kunai: watch films, series, anime and YouTube from your terminal. Type a title, press Enter, and it opens in mpv. It skips intros, keeps your place and tries another source when one is down." width="100%" />
</picture>

<h1>Kunai</h1>

**Watch films, series, anime and YouTube from your terminal.**

</div>

Kunai is free and open source. It finds a stream on a third-party site, opens it in your player and remembers where you stopped. It plays in mpv or VLC. YouTube and downloads also need yt-dlp.

[Set up a player](https://kunai.kitsunekode.in/docs/users/mpv-setup) / [See other install options](https://kunai.kitsunekode.in/docs/users/install-and-update)

**Linux and macOS**

```sh
curl -fsSL https://kunai.kitsunekode.in/install.sh | bash
```

**Windows PowerShell**

```powershell
irm https://kunai.kitsunekode.in/install.ps1 | iex
```

Then open a new terminal.

```sh
kunai                   # Open Kunai and pick a title
kunai -S "Dune"         # Search for a film
kunai -a -S "Frieren"   # Search for anime
kunai --continue        # Pick up where you stopped
```

<img src=".reference/design/brand/readme-demo.webp" alt="Someone pets Kanna the fox, searches for Sintel in Kunai and opens the film in mpv." width="100%" />

<sub>We shortened the waits in this Kitty recording. Films by <a href="https://studio.blender.org">Blender Studio</a>, CC BY.</sub>

[Try the browser demo](https://kunai.kitsunekode.in/#try) / [Play your first film](https://kunai.kitsunekode.in/docs/users/getting-started) / [Get help](https://kunai.kitsunekode.in/help) / [Releases](https://kunai.kitsunekode.in/releases) / [MIT license](LICENSE)

<a id="features"></a>
<a id="kunai-vs-ani-cli"></a>

## What it does

- **Films, series, anime and YouTube.** `Tab` switches between them.
- **Another source when one fails.** If playback stops, press `r` for a fresh stream or `Shift+F` for the next source.
- **Resume where you stopped.** Play the next episode, follow a series or keep a watchlist.
- **Watch offline.** Download episodes and play them with no connection.
- **Posters in your terminal.** Sharp in Kitty and Ghostty, simpler elsewhere, and `--plain` for screen readers.
- **Share a moment.** `Ctrl+Shift+S` in mpv copies a link that opens at that second.
- **Private by default.** No account. History stays on your machine. Usage counting is off until you turn it on.

Kunai is in beta. What a title offers, from quality to subtitles, depends on the site it comes from.

## On your phone

<a href="https://kunai.kitsunekode.in/phone"><img src=".reference/design/brand/readme-phones.webp" alt="Kunai on an iPhone and an Android phone. On one, someone plays Sintel. On the other, they search for a series and look through its episodes." width="100%" /></a>

Open [kunai.kitsunekode.in/phone](https://kunai.kitsunekode.in/phone) on the phone. Android gets an app to download. On an iPhone, Kunai runs inside [Scriptable](https://scriptable.app), a free app from the App Store. Neither needs a computer.

<sub>This is the real phone page with sample titles. Sintel, Tears of Steel and Cosmos Laundromat by <a href="https://studio.blender.org">Blender Studio</a>, CC BY.</sub>

## Quick start

### Install

```bash
curl -fsSL https://kunai.kitsunekode.in/install.sh | bash
```

The installer checks the download against its checksum and puts one program in
`~/.local/bin`. You do not need Node or Bun.

Homebrew, Scoop, Arch, npm and Bun are in the
[install guide](https://kunai.kitsunekode.in/docs/users/install-and-update).

<a id="dependencies-by-platform"></a>

### Get a player

```bash
sudo pacman -S mpv                               # Arch Linux
sudo apt install mpv                             # Debian, Ubuntu
brew install mpv                                 # macOS
winget install --id mpv-player.mpv-CI.MSVC -e    # Windows
```

YouTube and downloads also need [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation).
There are short guides for [Windows](https://kunai.kitsunekode.in/docs/users/windows),
[macOS](https://kunai.kitsunekode.in/docs/users/macos) and
[Linux](https://kunai.kitsunekode.in/docs/users/linux). The
[list of systems](https://kunai.kitsunekode.in/docs/users/platforms) covers WSL and terminal pictures. Android in Termux is
[experimental](https://kunai.kitsunekode.in/docs/users/android).

### Verify

```bash
kunai --version
mpv --version
kunai --setup
kunai -S "Dune"
```

### Ways to start

```bash
kunai --continue            # pick up an unfinished title
kunai -a -S "Demon Slayer"  # search anime
kunai -y -S "live coding"   # search YouTube
kunai -q -S "Dune"          # play the top result
kunai --offline             # open your downloads
```

<a id="inside-the-shell"></a>

## Keys worth knowing

| Key            | What it does                             |
| -------------- | ---------------------------------------- |
| `/`            | Open the command list                    |
| `Tab`          | Switch between series, anime and YouTube |
| `r`            | Get a fresh stream                       |
| `Shift+F`      | Try the next source                      |
| `o`            | Choose source, audio and subtitles       |
| `k`            | Choose quality                           |
| `Ctrl+Shift+S` | Copy a link to this second (in mpv)      |
| `Ctrl+C`       | Quit                                     |

Films and series share one mode. The bottom row shows the keys for the screen
you are on, and most of them can be clicked.
[All keys and commands](https://kunai.kitsunekode.in/docs/users/commands-and-shortcuts)

<a id="docs"></a>

## When something goes wrong

1. Open [Help](https://kunai.kitsunekode.in/help) and pick what you see.
2. Run `kunai doctor`. It checks the player, your connection and the sources, and
   says what to fix.
3. Run `/export-diagnostics` in Kunai, read the file, and attach it to a
   [report](https://github.com/KitsuneKode/kunai/issues/new/choose).

`kunai upgrade` updates Kunai the way you installed it. `kunai rollback` goes back
a version. `kunai uninstall` keeps your history unless you add `--purge`.

## Privacy

History, lists and downloads stay on your machine. Kunai looks titles up
on AniList and TMDB. List syncing and Discord are used only if you turn them on. If you turn usage counting on, it never includes
titles, searches, sources, stream links or file paths.
[Read what is stored and sent](https://kunai.kitsunekode.in/docs/users/reliability-and-privacy)

## Help keep streams working

[Report a broken source](https://github.com/KitsuneKode/kunai/issues/new?template=provider_issue.yml), [contribute a fix](CONTRIBUTING.md) or [sponsor Kunai](https://kunai.kitsunekode.in/support). Contributions help pay for source fixes, playback tests and clearer guides.

<!-- sponsors:start -->

[Join the wall or put your logo here](https://kunai.kitsunekode.in/support#spots).

<!-- sponsors:end -->

Built on [mpv](https://mpv.io), [yt-dlp](https://github.com/yt-dlp/yt-dlp),
[AniSkip](https://aniskip.com) and [VLC](https://www.videolan.org/vlc/), after the
example of [ani-cli](https://github.com/pystardust/ani-cli)
([how they compare](https://kunai.kitsunekode.in/docs/users/kunai-and-ani-cli)). Written with Bun,
TypeScript and Ink. [MIT licensed](LICENSE).

## Disclaimer

Kunai is a client-side playback tool. It does not host, upload, mirror, seed, or
distribute video content. Streams and related assets are served by non-affiliated
third-party providers. Use responsibly and in accordance with applicable laws and
service terms.

Catalog data and artwork for movies and series come from
[TMDB](https://www.themoviedb.org). This product uses the TMDB API but is not
endorsed or certified by TMDB. Anime metadata comes from
[AniList](https://anilist.co), with [Kitsu](https://kitsu.app) and
[Jikan](https://jikan.moe) (MyAnimeList) as fallbacks.
