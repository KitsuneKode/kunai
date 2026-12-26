---
status: current
lastReviewed: "2026-12-26T00:27:12Z"
---

# Share Links & PlaybackTargetRef

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Kunai copies browser-safe `https://kunai.kitsunekode.in/w/<code>` links while preserving the portable `kunai://` application handoff. Both decode to the same catalog-anchored playback target.

The web code is a checksummed, base64url-encoded ref. The landing page is a pure decoder: it uses no share database. Both Vercel Web Analytics and Speed Insights suppress `/w/` events through their `beforeSend` hooks. The filter checks the event URL, including relative URLs and delayed samples after navigation; malformed URLs fail closed. Ordinary non-share events retain their existing behavior. Compact `k1…` catalog codes are accepted directly and inside `/w/<code>`; search anchors deliberately have no compact form.

## URL grammar

```
kunai://play?cat=<ns>:<id>&kind=<movie|series|anime|video>&s=<season>&e=<episode>&abs=<absolute>&t=<seconds>&src=<providerId>&sq=<quality>&n=<label>&room=<name>&rs=<host:port>&rw=0
kunai://download?...   # same query params, queues a download instead of playback
```

Search fallback when no catalog id is known:

```
kunai://play?q=<query>&kind=...
```

### Parameters

| Param         | Meaning                                                                                                              |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| `cat`         | Catalog anchor: `tmdb`, `anilist`, `mal`, `imdb`, or `youtube` namespace + id (`tmdb:1396`)                          |
| `q`           | Search query fallback (mutually exclusive with `cat`)                                                                |
| `kind`        | `movie`, `series`, `anime`, or `video`. Optional: a link without it is read as `series`, whatever the namespace says |
| `s` / `e`     | Season and episode (1-based)                                                                                         |
| `abs`         | Absolute episode number (anime)                                                                                      |
| `t`           | Start timestamp in seconds, `1m23s`, or `1:23`                                                                       |
| `src`         | Provider hint (`allanime`, etc.)                                                                                     |
| `sq`          | Quality hint                                                                                                         |
| `n`           | Human label (not required for resolution)                                                                            |
| `room` / `rs` | A Syncplay room to join and its server. One without the other is ignored                                             |
| `rw`          | `0` when that room does not wait for someone who is loading                                                          |

Parser returns `null` when neither `cat` nor `q` is present, or when the catalog namespace is invalid.

## Lane

A resolved link plays in its own lane (anime, series or youtube), whatever the
recipient's session was in. `alignSessionToShareTarget` applies it through the
shared `alignSessionLane` for `--open`, confirmed protocol links and `/watch`
(both its catalog and search branches). The `src` hint is used only when that
provider serves the link's lane; otherwise the lane's default stands. Queue
rows, post-play advances and inbox play-now take the same step, so no launch
inherits the previous lane's provider chain.

## Code map

| Path                                                        | Role                                                      |
| ----------------------------------------------------------- | --------------------------------------------------------- |
| `packages/types/src/share.ts`                               | Shared CLI/docs codec, HTTPS envelope, and compact codes  |
| `apps/cli/src/domain/share/playback-target-ref.ts`          | CLI-local re-export seam                                  |
| `apps/cli/src/app/bootstrap/share-ref-from-context.ts`      | Build refs from title/session context                     |
| `apps/cli/src/app/bootstrap/resolve-share-target.ts`        | Container-aware resolver (catalog, search, anime mapping) |
| `apps/cli/src/app/bootstrap/apply-resolved-share-target.ts` | Apply resolved targets to bootstrap launch                |
| `apps/cli/src/app/bootstrap/share-bootstrap-start.ts`       | One-shot shared timestamp mailbox for first play          |
| `apps/cli/src/infra/share/copy-share-link.ts`               | Clipboard helper                                          |
| `apps/cli/src/domain/share/qr-code.ts`                      | Dependency-free QR Model 2 encoder                        |
| `apps/cli/src/app-shell/share-qr-shell.tsx`                 | Half-block terminal QR surface                            |
| `apps/docs/app/w/[code]/page.tsx`                           | Stateless browser fallback and app handoff                |

## Surfaces

- `/share` — copy the browser-safe HTTPS form (optional timestamp picker when resume position exists)
- `/share --qr` — show a compact HTTPS QR and copy the full HTTPS form
- `/watch` — parse HTTPS, `kunai://`, or compact clipboard input, resolve, launch with `startSeconds`
- `kunai --open <url>` — trusted launch (no protocol confirmation)
- `kunai --handoff-url <url>` — OS protocol handler path (confirmation required)
- Post-play **Share** action and history **Copy share link**
- mpv `Ctrl+Shift+S` — copy the HTTPS link at live `time-pos`
- Discord Rich Presence — **Play on Kunai** button carrying the https web-share URL, plus an https catalog button; the `kunai://` ref also stays in presence text (Discord only allows http(s) button URLs, so the play button uses the web route)

## Lane and provider

A share link's `kind` chooses the lane (`anime`, `video` → YouTube, anything
else → series/movie). Launch-time links and `/watch` both go through
`alignSessionToShareTarget`: when the session is in another lane it
switches to that lane's default provider; already in the lane, it keeps the
session's provider. A `src=` hint applies only when that provider belongs to the
link's lane, so an anime provider hint never lands on a TMDB movie.

## Timestamp resume

A shared `t=` is an instruction: it sets the start of the first episode of the
launch, wins over local history, and skips the resume prompt
(`sharedStartOverride` in `apps/cli/src/app/playback/playback-start-intent.ts`).
`t=0` means "from the beginning", not "no timestamp". It is consumed once from
the start mailbox, so every later episode (auto-advance, navigation) resumes
from its own history.

A search-anchored link (`q=`, used for titles without a portable catalog id)
keeps its `s`/`e`/`abs` too. At startup (`--open`, protocol handoff) the
episode becomes the session's `requestedEpisode` — the same channel as `-e`,
which still wins — and is armed once the auto-picked title is known, so the
timestamp lands on the episode the link names. `/watch` opens the query
mid-session and leaves the pick to the viewer, so it says which episode and time
the link names instead of dropping them (`noteShareTarget`).

A catalog link that names an episode marks its title `launchSource: "picked"`
(`resolve-share-target.ts`), so it plays that episode without asking where to
start, whatever was watched last.

## Rooms

A link with a room opens its title like any other. `alignSessionToShareTarget`
leaves the invitation with `watchTogether.invite`, and `PlaybackPhase` asks
about it before anything plays (`answerInvite`). Nothing is sent to the server
until the person says yes. Links with a room have no compact `k1…` form.
`kunai --join` takes such a link, a room name, or `host:port/room`
(`app/bootstrap/pending-share-launch.ts`).

## Examples

```text
kunai://play?cat=tmdb%3A1396&kind=series&s=1&e=3
kunai://play?cat=anilist%3A21&kind=anime&s=1&e=1&t=120
kunai://play?q=One%20Piece&kind=anime
https://kunai.kitsunekode.in/w/v1.<encoded-ref>
k1pts.1396.1.3.<checksum>
kunai --open "kunai://play?cat=tmdb%3A438631&kind=movie"
```
