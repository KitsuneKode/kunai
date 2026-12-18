# Kunai 0.4.1

Released 2026-12-17

Stop replaying external-subtitle removals after mpv rejects one or after the
removal has already succeeded.

Playback rescue, relay outage fallback, and honest provider health — plus a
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

Show the playback loading shell as soon as a play request enters PlaybackPhase, with honest pre-resolve staging instead of waiting through silent dependency and catalog bootstrap work.

Balanced playback startup now keeps its 1080p promise.

### Fixes

- `balanced` startup no longer drifts to 2160p just because a provider lists a
  higher rung. Kunai picks the best ready stream at or below 1080p first, only
  stepping above 1080p when no such rung exists; `quality-first` and explicit
  quality pins still opt into higher playback.
- HiAnime and AnimeGG resolve gates no longer spend their probe budget on a
  dead host's sibling quality rungs: a host-scoped refusal skips that host and
  the walk reaches the next host instead of ending exhausted.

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
