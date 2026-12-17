<div align="center">

<img src=".reference/design/brand/kunai-readme-hero.svg" alt="Kunai terminal media client" width="680" />

<h1>Kunai</h1>

**Watch anime, movies, TV series and YouTube from your terminal — no browser tabs, no popups, no ads.**
Search across 18 direct providers and play straight in `mpv`, with 4K/HDR10, ASS/SRT subtitles, inline terminal posters, resume, automatic failover and offline downloads.

[![CI](https://github.com/KitsuneKode/kunai/actions/workflows/ci.yml/badge.svg)](https://github.com/KitsuneKode/kunai/actions/workflows/ci.yml)
&nbsp;[![npm](https://img.shields.io/npm/v/@kitsunekode/kunai?color=ff8fb0&label=kunai&logo=npm)](https://www.npmjs.com/package/@kitsunekode/kunai)
&nbsp;![built with](https://img.shields.io/badge/built%20with-Bun-ff8fb0)
&nbsp;![player](https://img.shields.io/badge/player-mpv-4fd1c5)
&nbsp;[![license](https://img.shields.io/badge/license-MIT-968a98)](LICENSE)

**Linux / macOS**

```bash
curl -fsSL https://kunai.kitsunekode.in/install.sh | bash
```

**Windows (PowerShell)**

```powershell
irm https://kunai.kitsunekode.in/install.ps1 | iex
```

Then run:

```bash
kunai                 # first run: a short setup, then titles to pick from
kunai -S "Frieren"    # or search on launch
```

Native binaries include their runtime. Kunai plays in mpv, or in VLC if that is
what you have. It does not host or mirror media; see the [disclaimer](#disclaimer).

[Installation guide](https://kunai.kitsunekode.in/docs/users/install-and-update) ·
[What you can do](https://kunai.kitsunekode.in/docs/users/what-you-can-do) ·
[Release notes](https://kunai.kitsunekode.in/releases)

![Kunai walkthrough: type a search, preview a title, choose an episode and recover playback](.reference/design/brand/demo-ui-walkthrough.gif)

[Watch the MP4 walkthrough](.reference/design/brand/demo-ui-walkthrough.mp4)

</div>

Kunai keeps search, title details, episodes and playback controls in one
keyboard-driven terminal session. The shell stays open while mpv plays, so you
can switch sources, manage Up Next or find your next video.

Kunai is in beta. This README describes the current source; check the
[release notes](https://kunai.kitsunekode.in/releases) for the published version.
Provider availability, subtitles and quality choices depend on the title,
upstream service and your network.

## Why Kunai

Skip heavy browser tabs, popup overlays, and dead embeds. Kunai runs as a self-contained native binary (no Node or Bun runtime required) and hands verified direct streams straight to hardware-decoded `mpv`.

|                       | Browser + streaming sites             | Single-purpose TUIs                | **Kunai**                                                                                              |
| --------------------- | ------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Catalogs**          | Separate sites per lane               | Usually YouTube-only or anime-only | **Movies, TV series, anime & YouTube** in one shell (`Tab` switches lane)                              |
| **Playback**          | Browser video + ads/popups            | `mpv` launch & exit                | **Persistent `mpv` IPC** (or VLC fallback), Wayland-safe, 4K/HDR10, ASS/SRT softsubs, AniSkip          |
| **Reliability**       | Hunt mirrors manually when one stalls | Single backend                     | **18 direct providers**, cold-start hedging, and live `/fallback` (`Shift+F`) without restarting `mpv` |
| **Library & Offline** | Scattered tabs & accounts             | Minimal or none                    | **Local SQLite** resume, Up Next, Watchlist, Playlists, Release Calendar & offline `/library`          |
| **Terminal Polish**   | N/A                                   | Plain menus                        | Inline **Kitty / Ghostty / Sixel / iTerm2** posters, mouse + keyboard, screen-reader `--plain` mode    |

- **Find something to watch.** Search anime, movies, TV series and
  YouTube. Preview details and inline posters before opening a result — dwelling
  on a movie pre-warms its lead stream so `Enter` starts faster.
- **Recover when playback stalls.** Refresh the current stream, choose
  another source or try the next compatible provider without restarting.
- **Continue watching.** Resume from local history, arrange Up Next,
  save a Watchlist and organize Playlists.
- **Watch offline.** Queue supported media for offline use, then play
  downloaded media from Library.
- **Use the controls you prefer.** Navigate with the keyboard or supported
  mouse controls. Each screen shows its available shortcuts.

<a id="kunai-vs-ani-cli"></a>

For viewers looking for an **ani-cli alternative**, Kunai brings anime and
other video catalogs into a persistent terminal interface. It builds on tools
such as ani-cli, mpv and yt-dlp; playback remains in mpv.

## Quick Start

### Install Kunai

Use the native installer for a self-contained binary:

```bash
curl -fsSL https://kunai.kitsunekode.in/install.sh | bash
```

```powershell
irm https://kunai.kitsunekode.in/install.ps1 | iex
```

Or use npm with Node on your PATH:

```bash
npm install -g @kitsunekode/kunai
```

Native binaries need no separate Bun or Node installation. The npm and Bun
global-package channels use a Node launcher and need Node on your PATH.

For Homebrew on macOS or Linux, add the in-repo tap and install Kunai:

```sh
brew tap kitsunekode/kunai https://github.com/KitsuneKode/kunai
brew install kitsunekode/kunai/kunai
```

For Scoop on Windows:

```powershell
scoop bucket add kunai https://github.com/KitsuneKode/kunai
scoop install kunai/kunai
```

Use `brew upgrade kunai` or `scoop update kunai` to update these installs,
including v0.3.0.

Starting with v0.4.0, signed releases also carry the Arch Linux recipe:

```sh
mkdir kunai-bin && cd kunai-bin
gh release download v0.4.0 -R KitsuneKode/kunai -p PKGBUILD
less PKGBUILD
makepkg -si
```

<a id="dependencies-by-platform"></a>

### Install Playback Tools

| Tool                                                    | When you need it                                    |
| ------------------------------------------------------- | --------------------------------------------------- |
| [mpv](https://mpv.io/installation/)                     | Desktop playback                                    |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation) | YouTube playback and offline downloads              |
| ffprobe, included with FFmpeg                           | Download validation where available                 |
| curl-impersonate                                        | Providers that require an impersonating HTTP client |

Install mpv with your package manager:

```bash
sudo pacman -S mpv                              # Arch Linux
sudo apt install mpv                            # Debian / Ubuntu
brew install mpv                                # macOS
winget install --id mpv-player.mpv-CI.MSVC -e     # Windows
```

See the [installation guide](https://kunai.kitsunekode.in/docs/users/install-and-update)
for optional tools and the [platform guide](https://kunai.kitsunekode.in/docs/users/platforms)
for support levels, Alpine, WSL and terminal images.

### Verify

```bash
kunai --version
mpv --version
kunai --setup
kunai -S "Dune"
```

### Search and Resume

```bash
kunai -q -S "Dune"          # search and play the top result
kunai                       # browse; the first run asks two questions
kunai -a -S "Demon Slayer"  # search anime
kunai -y -S "live coding"   # search YouTube
kunai --continue            # resume an unfinished title
```

`-q` plays the top result. Without it, a search opens results; select a title
to play. A command that names what to open skips setup, so `kunai --setup`
above is optional: a bare `kunai` asks what you watch most and whether to share
an anonymous usage ping, then opens Browse with the cursor in the search field.

<a id="features"></a>

## Watching, Organized

| Workflow                | What Kunai provides                                                       |
| ----------------------- | ------------------------------------------------------------------------- |
| Search and previews     | Type-ahead suggestions, title details and mode-specific search history    |
| Sources and tracks      | Provider, source, quality, audio and subtitle choices where available     |
| Continue watching       | Local resume positions and episode navigation                             |
| Up Next                 | A recoverable playback order, separate from saved Playlists               |
| Watchlist and Playlists | Save titles for later and organize named collections                      |
| Downloads and Library   | Opt-in download jobs and local playback                                   |
| Discovery               | Recommendations and release-calendar views when catalog data is available |
| Autoskip                | Intro, recap and credits controls when supported timing data exists       |
| Personalization         | Themes, contextual tips and optional Discord Rich Presence                |

Read the [feature guide](https://kunai.kitsunekode.in/docs/users/what-you-can-do)
for supported workflows and limitations. Mobile terminal work is
[experimental](https://kunai.kitsunekode.in/docs/users/mobile-preview).

<a id="inside-the-shell"></a>

### Controls to Start With

```text
/             command palette
Tab           switch between series, anime and YouTube modes
o             open Tracks during playback
k             choose quality during playback
r             recover the current stream
Shift+F       try the next compatible provider
Ctrl+Shift+S  copy a link that starts at this moment (in mpv)
Ctrl+C        quit
```

Movies and TV series share series mode. The footer shows the shortcuts for the
screen you are using. See [commands and shortcuts](https://kunai.kitsunekode.in/docs/users/commands-and-shortcuts)
for the full list.

## Local Data and Optional Integrations

History, Up Next, Playlists and download records are stored on your machine.
Kunai does not require a Kunai account. Optional AniList and TMDB integrations
send progress to the service you connect; Discord presence is opt-in.

Usage analytics requires explicit consent. It does not include titles,
queries, providers, stream URLs or file paths. See
[reliability and privacy](https://kunai.kitsunekode.in/docs/users/reliability-and-privacy).

<a id="docs"></a>

## Get Help and Keep Kunai Updated

- [Troubleshooting](https://kunai.kitsunekode.in/docs/users/troubleshooting): find a recovery step for your symptom.
- [Providers](https://kunai.kitsunekode.in/docs/users/providers): understand source capabilities and availability.
- [Downloads and offline](https://kunai.kitsunekode.in/docs/users/downloads-and-offline): manage jobs and local media.
- [Customization](https://kunai.kitsunekode.in/docs/users/customization): set language, quality and theme preferences.
- [Diagnostics](https://kunai.kitsunekode.in/docs/users/diagnostics-and-reporting): inspect and export a redacted report.

Run `kunai doctor` to check installation and tool discovery.
Keep it current with `kunai upgrade`, which follows your install channel.
`kunai uninstall` keeps your data unless you explicitly add `--purge`.

## Contribute

Provider fixes, platform testing, accessibility improvements and clear bug
reports help Kunai stay useful. Read [CONTRIBUTING.md](CONTRIBUTING.md) before
opening a change, or [report an issue](https://github.com/KitsuneKode/kunai/issues).

Kanna, Kunai's fox, appears during setup and in the shell. Read
[Kanna's guide](https://kunai.kitsunekode.in/docs/users/kanna) for her controls.

Built with Bun, TypeScript, React and Ink, with help from mpv, yt-dlp, ani-cli,
AniSkip and VLC. Kunai is [MIT licensed](LICENSE).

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
