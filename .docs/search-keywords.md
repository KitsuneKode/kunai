---
status: current
lastReviewed: "2026-12-24T07:29:23Z"
---

# Which page answers which search

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

One page for each thing people look for. Before you add a guide, find its search here: if a page has
it, improve that page. Volume is unknown for every row, because we have no source for it. The
"found today" column is what a web search returned on December 24, 2026. Replace guesses with real
queries once Search Console has some ([search-console.md](./search-console.md)).

| Someone searches for                                                    | Page                                 | Found today                                   |
| ----------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------- |
| kunai cli, kunai terminal                                               | `/`                                  | Other projects. Our site did not appear       |
| install kunai, uninstall kunai                                          | `/docs/users/install-and-update`     | Not searched                                  |
| watch movies from terminal, tv shows in terminal                        | `/docs/users/films-and-series`       | mov-cli pages, Baeldung, How-To Geek          |
| watch anime in terminal, dub                                            | `/docs/users/anime`                  | ani-cli and its forks                         |
| youtube in terminal, mpv youtube, yt-dlp mpv "confirm you're not a bot" | `/docs/users/youtube`                | Red Hat, Baeldung, yt-x, forum threads        |
| ani-cli alternative, ani-cli vs                                         | `/docs/users/kunai-and-ani-cli`      | GitHub forks, AlternativeTo                   |
| lobster, luffy, mov-cli or viu alternative; terminal streaming apps     | `/docs/users/terminal-apps-compared` | Project pages. No comparison                  |
| mpv or vlc, for a terminal app                                          | `/docs/users/mpv-or-vlc`             | General comparisons, none about terminal apps |
| install mpv, "mpv is not recognized"                                    | `/docs/users/mpv-setup`              | Chocolatey, answers about ffmpeg, forums      |
| anime or movies in Windows Terminal, without Git Bash                   | `/docs/users/windows`                | ani-cli's README, gists                       |
| the same on a Mac                                                       | `/docs/users/macos`                  | READMEs                                       |
| the same on Arch, Ubuntu, Fedora                                        | `/docs/users/linux`                  | READMEs, manual pages                         |
| ani-cli termux, anime in termux                                         | `/docs/users/android`                | READMEs                                       |
| pictures in tmux, kitty or WSL                                          | `/docs/users/platforms`              | yazi and kitty docs                           |
| kunai not working (what to press)                                       | `/help`                              | Not searched                                  |
| a Kunai error message, no stream found                                  | `/docs/users/troubleshooting`        | Not searched                                  |
| is a source down                                                        | `/docs/users/provider-status`        | Not searched                                  |

Every other guide answers a question of someone who already uses Kunai. Its title says what it does,
with Kunai's name in it.

## Rules

- One `searchTitle` for one intent, 60 characters at most. Tests reject a repeated title.
- Write "films" in the text. Titles and descriptions may say "movies" and "TV shows", the words
  people type.
- An error message is worth quoting exactly, once, next to its fix.
- Say what Kunai does not do in the same place as what it does.
- Facts about another app come from its own page, with the date you read them. Check
  `/docs/users/terminal-apps-compared` and `/docs/users/kunai-and-ani-cli` again at each release.
- No page for a word alone, no lists of words, no hidden text, no invented numbers.
- A new guide needs an entry in `docs/users/meta.json` and in `apps/docs/lib/doc-navigation.ts`, and a
  link from a guide people already read.

## Not worth a page

- "ani-cli not working": its own project answers that. Our comparison covers people who want
  something else.
- "Free movies" and names of films: we do not have the films, and such a page would mislead.
