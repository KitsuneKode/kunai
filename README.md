<div align="center">

<img src=".reference/design/brand/readme-banner.webp" alt="Kunai: type a title, watch it in mpv" width="100%" />

<h1>Kunai</h1>

**Watch anime, films, series and YouTube from your terminal.**<br />
Kunai finds a stream on third-party sites, checks that it plays, and opens it in `mpv` or VLC.

[![CI](https://github.com/KitsuneKode/kunai/actions/workflows/ci.yml/badge.svg)](https://github.com/KitsuneKode/kunai/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@kitsunekode/kunai?color=ff8fb0&label=version)](https://www.npmjs.com/package/@kitsunekode/kunai)
[![MIT license](https://img.shields.io/badge/license-MIT-7b79c9)](LICENSE)

**Linux and macOS**

```bash
curl -fsSL https://kunai.kitsunekode.in/install.sh | bash
```

**Windows (PowerShell)**

```powershell
irm https://kunai.kitsunekode.in/install.ps1 | iex
```

```bash
kunai                 # search for something to watch
kunai -S "Frieren"    # or go straight to a search
```

<img src=".reference/design/brand/readme-demo.webp" alt="Petting Kanna the fox in Kunai, then a search for the film Sintel, which plays in mpv" width="100%" />

<sub>Recorded in Kitty, waits trimmed. Films by <a href="https://studio.blender.org">Blender Studio</a>, CC BY.</sub>

[Try it in your browser](https://kunai.kitsunekode.in) ·
[Documentation](https://kunai.kitsunekode.in/docs) ·
[Help](https://kunai.kitsunekode.in/help) ·
[Releases](https://kunai.kitsunekode.in/releases)

</div>

<a id="features"></a>
<a id="kunai-vs-ani-cli"></a>

## What it does

- **Everything in one search.** Press `Tab` to switch between series and films, anime, and YouTube.
- **A stream dies, you keep watching.** Press `r` for a fresh stream or `Shift+F` for the next source.
- **It remembers.** Resume where you stopped, play the next episode, follow a series, keep a watchlist.
- **Watch offline.** Download episodes and play them with no connection.
- **Posters in your terminal.** Full pictures in Kitty and Ghostty, sixel or colour blocks elsewhere, and `--plain` for screen readers.
- **Share a moment.** `Ctrl+Shift+S` in mpv copies a link that opens at that second.
- **Private by default.** No account. History stays on your machine. Usage counting is off until you turn it on.

Kunai is in beta. What a title offers, from quality to subtitles, depends on the site it comes from.

## Quick Start

### Install

```bash
curl -fsSL https://kunai.kitsunekode.in/install.sh | bash
```

The installer checks the download against its checksum and puts one program in
`~/.local/bin`. You do not need Node or Bun.

Homebrew, Scoop, Arch, npm and manual downloads are in the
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
[platform guide](https://kunai.kitsunekode.in/docs/users/platforms) covers WSL and terminal pictures. Android in Termux is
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
| `/`            | Open every command                       |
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
2. Run `kunai doctor` for install problems.
3. Run `/export-diagnostics` in Kunai, read the file, and attach it to a
   [report](https://github.com/KitsuneKode/kunai/issues/new/choose).

`kunai upgrade` updates Kunai the way you installed it. `kunai rollback` goes back
a version. `kunai uninstall` keeps your history unless you add `--purge`.

## Privacy

History, lists and downloads stay on your machine. Kunai looks titles up
on AniList and TMDB. List syncing and Discord are used only if you turn them on. If you turn usage counting on, it never includes
titles, searches, sources, stream links or file paths.
[Read what is stored and sent](https://kunai.kitsunekode.in/docs/users/reliability-and-privacy)

## Help keep it working

Streaming sites change often. The most useful thing you can send is
[a report of a source that broke](https://github.com/KitsuneKode/kunai/issues/new?template=provider_issue.yml).
Code and guide fixes are welcome too: start with [CONTRIBUTING.md](CONTRIBUTING.md).
If Kunai is part of your evenings, you can [sponsor it](https://kunai.kitsunekode.in/support).

<!-- sponsors:start -->

No company sponsors Kunai yet. [Your logo could be here](https://kunai.kitsunekode.in/support).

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
