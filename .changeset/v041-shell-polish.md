---
"@kitsunekode/kunai": patch
---

A shell polish update: one way to confirm and back out of anything, a useful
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
