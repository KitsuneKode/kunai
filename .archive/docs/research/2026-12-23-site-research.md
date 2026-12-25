---
status: current
lastReviewed: "2026-12-23"
---

# Site research: what the best pages do, what people search for

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Pages were opened at 1440 and 390 px on 2026-12-23. "Effect" is our reading of why a page works.
Nobody publishes conversion numbers for these pages, so treat it as judgement, not measurement.

## What the pages do

| Page                                                                            | What a visitor sees first                                                                             | Effect                                               |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [Atuin](https://atuin.sh)                                                       | Headline, install command and the working product side by side; "Open source", "Local-first" under it | What, proof and action need no scroll                |
| [Bun](https://bun.sh)                                                           | Command with a system switch and a link to read the script                                            | Removes the fear of piping a script to a shell       |
| [Ghostty](https://ghostty.org)                                                  | One animated terminal, two buttons, about 145 words                                                   | One idea, remembered                                 |
| [Charm](https://charm.sh)                                                       | Own art, then short muted clips (WebM and MP4)                                                        | Style of its own, product still visible              |
| [opencode](https://opencode.ai)                                                 | Clip in AV1, HEVC and MP4, nothing fetched until needed                                               | A video that costs the first paint nothing           |
| [Linear](https://linear.app), [Screen Studio](https://screen.studio)            | The product, large, directly under the headline                                                       | The picture explains, not the text                   |
| [Mobbin](https://mobbin.com)                                                    | A different clip for each screen width                                                                | A phone gets a shot made for it                      |
| [Stremio](https://www.stremio.com)                                              | Posters and one download button for your system                                                       | Closest neighbour; shows the content people came for |
| [Vue sponsors](https://vuejs.org/sponsor/)                                      | People and companies in separate sections, each tier with what it gives                               | A company can decide without writing an email        |
| [Awwwards](https://www.awwwards.com), [Vibrant](https://vibrant.design) winners | One loud type voice, one signature picture, few words                                                 | They do one thing far, not ten things                |

Also opened: Warp, Raycast, Cursor, Jellyfin, Yazi, GoReleaser. Did not load: zed.dev, the Tailwind
sponsor page, Vite, Biome.

## What we decided

1. **Hero.** Headline, one line of text, the command, then the clip, on one screen. The painted night
   stays behind it as the signature picture. The still poster is a normal picture in the page and is
   the largest paint. The clip loads after the page, plays muted in a loop only while on screen, has a
   pause button, and stays still for reduced motion or data saving.
2. **One argument.** What it plays, how it finds a stream, why trust it, try it, two things it does
   beyond playing, questions, install again.
3. **One memorable moment:** the terminal you can type in. It also shows calendar, queue, downloads
   and sync, so those need no section of their own.
4. **Trust beside the command,** as Bun does: read the script, read the code, read what is sent.
5. **Sponsors** come from one file, `apps/docs/lib/sponsors.ts`. An empty place says "Your logo here".

## What people search for

Result pages were read on 2026-12-23. We have no search volumes: that needs Search Console or a paid
tool, so the order below is by how clear the intent is.

| Query                                                   | Wants                                    | Page                             | Title in results                                         |
| ------------------------------------------------------- | ---------------------------------------- | -------------------------------- | -------------------------------------------------------- |
| kunai cli, kunai anime                                  | The project                              | `/`                              | Kunai: watch anime, films and YouTube in your terminal   |
| watch anime in terminal                                 | A tool and how to use it                 | `/docs/users/anime`              | How to watch anime in your terminal, sub or dub          |
| ani-cli alternative, ani-cli vs                         | A fair comparison                        | `/docs/users/kunai-and-ani-cli`  | Looking for an ani-cli alternative? Kunai compared       |
| ani-cli for windows, watch anime cmd                    | A way without Git Bash                   | `/docs/users/windows`            | Watch anime and films in Windows Terminal with Kunai     |
| ani-cli mac, terminal anime mac                         | Homebrew steps                           | `/docs/users/macos`              | Watch anime and films from the Mac terminal with Kunai   |
| watch movies from terminal linux, terminal movie player | A tool for films, not a player for files | `/docs/users/linux`              | Watch anime and films from the Linux terminal with Kunai |
| ani-cli termux, watch anime termux                      | Phone steps                              | `/docs/users/android`            | Kunai on Android: watch from Termux in VLC or mpv        |
| youtube in terminal, youtube mpv                        | Search and play                          | `/docs/users/youtube`            | How to watch YouTube in your terminal with mpv           |
| install mpv windows, mpv not in PATH                    | The exact steps                          | `/docs/users/mpv-setup`          | How to install mpv on Windows, macOS and Linux           |
| kunai install, kunai update, kunai uninstall            | The command                              | `/docs/users/install-and-update` | Install, update or remove Kunai on any system            |
| kunai not working, kunai no stream                      | A fix now                                | `/help`                          | Kunai not working? Fix playback, subtitles and installs  |
| sponsor kunai                                           | What it gives                            | `/support`                       | Sponsor Kunai, or help keep it working for free          |

Descriptions live beside each title: `description` in the page's front matter, or `buildPageMetadata`
in the page. Each query has one page, so our pages do not compete with each other.

What the results show today: ani-cli's own repository and guides hold the anime queries. "Movies from
terminal" is weak, because mov-cli says it is no longer maintained. Windows questions about ani-cli
are mostly about Git Bash, which Kunai does not need. "ani-cli not working" is a real query, but a page
for it would only exist to catch traffic, so the comparison page answers it in one honest row.

## Facts about other tools

From the [ani-cli README](https://github.com/pystardust/ani-cli) at v5.2.4: anime only, one site, GPL-3.0,
English subtitles, plays in mpv, VLC and IINA, Syncplay support. Windows goes through Git Bash or WSL.
It runs on iPhone, Steam Deck and BSD, where Kunai does not. The page says so. Check it again when
ani-cli makes a release.

## Structured data

Google [no longer shows FAQ results](https://developers.google.com/search/updates) (2026) and dropped
HowTo results earlier. So no new FAQ or HowTo markup. We use WebSite, SoftwareApplication,
VideoObject for the clip, TechArticle and BreadcrumbList, each only for what the page shows.

## Speed

Home page, Lighthouse phone settings, before and after in turn, four rounds, on a busy machine:

|                           | Before                        | After                                       |
| ------------------------- | ----------------------------- | ------------------------------------------- |
| Performance               | 72, 99, 91, 76                | 99, 99, 99, 98                              |
| Largest paint             | 1.21 to 1.24 s (the headline) | 1.66 to 1.67 s (the picture of the product) |
| Blocking time             | 119 to 1651 ms                | 79 to 147 ms                                |
| Layout shift              | 0                             | 0                                           |
| Script                    | 282 KB                        | 173 KB                                      |
| All files before the clip | 2403 KB                       | 728 KB                                      |

The clip adds 372 KB on a phone, after that. Two causes worth remembering:

- A clip that starts too soon after load can freeze the page for up to a second while it waits for the
  browser's graphics process. It starts 1.5 s after load for that reason.
- Lighthouse without a graphics card shows that wait as blocking time. Run it with
  `--use-gl=angle --use-angle=gl-egl --ozone-platform=headless` before trusting a bad number.
