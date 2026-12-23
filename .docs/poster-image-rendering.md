---
status: current
lastReviewed: "2026-12-23T13:42:49Z"
---

# Poster and terminal image output

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Use this doc when changing terminal poster previews, capability detection, the shared image subsystem, or Ink app-shell poster behavior.

## Code map

| Area                                            | Role                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/cli/src/image/`                           | Shared subsystem: capability detection (`detectImageCapability()`), the `Bun.Image` preparation seam (`native-image.ts`), and the PNG bridge (`decode.ts`). The old `convert.ts` ImageMagick path and the runtime `jpeg-js` decoder were removed. Ink shell renders from prepared posters in `app-shell/poster-renderer.ts` |
| `apps/cli/src/app-shell/poster-renderer.ts`     | App-shell rendering: plans one renderer, then draws a `PreparedPoster` — Kitty graphics, iTerm2 inline images, measured Sixel overlays, or half-block text; returns `PosterResult` (`kitty`, `sixel`, `text`, or `none`)                                                                                                    |
| `apps/cli/src/app-shell/terminal-pictures.ts`   | What Kitty and Ghostty hold for us: one upload per picture and size, freed by id when newer ones need the room (24 MB, 96 pictures) and on exit. What is on screen is never freed                                                                                                                                           |
| `apps/cli/src/app-shell/image-pane.ts`          | Fetches TMDB/remote bytes or local thumbnail bytes and draws them. Kitty pictures go to `terminal-pictures`; Sixel, inline and block drawings stay in an 8 MB cache keyed by URL/path, dimensions, **renderer id** and, for Sixel and inline, the slot                                                                      |
| `apps/cli/src/app-shell/poster-source-cache.ts` | Resolves TMDB poster paths, absolute remote URLs, and local `file://` / absolute thumbnail paths without confusing local files for TMDB paths                                                                                                                                                                               |
| `apps/cli/src/ui.ts`                            | `checkDeps()` snapshot: `image` capability plus playback tools; posters contribute no dependency                                                                                                                                                                                                                            |

Use `@/image` or `apps/cli/src/image/index.ts` (the old `apps/cli/src/image.ts` file was removed).

## Capability selection (summary)

- **TTY / disable**: non-TTY stdout or `KUNAI_POSTER=0|false` → no posters.
- **Overrides**: `KUNAI_IMAGE_PROTOCOL=auto|none|kitty|iterm|sixel|symbols|half-block` (invalid values fall back to auto with optional debug log). Overrides are resolved before every heuristic below and always win.
- **Startup probe**: one Kitty-graphics query + DA1 is sent before Ink mounts (`image/probe.ts`). What the terminal _answers_ beats what its name implies — it is the only way to learn that a Windows Terminal is ≥1.22 or that an unrecognised terminal does sixel.
- **Probe limits**: plain mode and disabled posters skip the probe. The probe bounds the accumulated reply and restores terminal input mode when it finishes or abandons the exchange.
- **Multiplexers**: tmux 3.3+ can forward Kitty graphics when the pane's effective `allow-passthrough` option is `on` or `all`, and the outer terminal is Kitty or Ghostty or confirms Unicode placeholders. Add `set -g allow-passthrough on` to your tmux configuration. Kunai checks the attached client's terminal name because pane environment variables can outlive a reattach. It uses half-block for screen, Zellij, and tmux sessions without sufficient capability evidence.
- **Native Sixel in tmux**: when Kitty passthrough is unavailable, tmux 3.4+ selects the measured Sixel overlay only if the running server advertises sixel in its own DA1 reply **and** the single attached client lists `sixel` in `#{client_termfeatures}`. tmux answers DA1 for itself in any sixel-enabled build, whatever the outer terminal can do, and replaces the image with the text `SIXEL IMAGE (WxH)` for a client that cannot draw it, so the DA1 answer alone is not enough. The query and the pixels go directly to tmux. `KUNAI_IMAGE_TMUX=0` controls Kitty passthrough only.
- **Auto path**: Kitty/Ghostty → `kitty-native`; WezTerm with an accepted Kitty query → `kitty-direct` (not Konsole: it treats `d=I` like `d=i` and never frees stored image data, so it stays on its probe-confirmed sixel path); probe-confirmed Kitty on an unknown terminal → `kitty-native`; iTerm2 or VSCode ≥1.80 → `iterm-inline`; probe-confirmed sixel or WezTerm → `sixel`; otherwise **half-block**. Direct Kitty, iTerm2 and Sixel use measured post-frame overlays.
- **`iterm-inline` outranks sixel.** It transmits the prepared PNG verbatim. Sixel uses a limited palette even on a terminal that supports both.
- **Sixel colour** uses median cut followed by Floyd–Steinberg error diffusion. After a positive DA1 answer, xterm, foot, and native tmux can report their colour register limit through XTSMGRAPHICS. The interactive encoder uses up to 128 register slots, including its transparency index: at HiDPI cell sizes 256 colours roughly doubled encode time (synchronous on the input thread) and replay bytes without a visible gain. It keeps the 64-slot cap without a reply, including on Windows Terminal, and caps each replay at 256 KiB. Over the cap it cuts the palette in proportion to the overshoot (at least halving), so a large poster can still fit at 16 or 8 colours, then shrinks the image, and falls back to half-block only if it still exceeds the cap. A picture that fades into the page passes `ground`, which keeps the page colour as an exact palette entry; otherwise the darkest average stands in for it and the edge of the fade shows.
- **iTerm2 detection accepts `LC_TERMINAL`,** which iTerm2 forwards through ssh where `TERM_PROGRAM` is lost. It is checked after the kitty-compatible names so an inherited value cannot outrank the terminal actually in front of the user.
- **VSCode is version-gated** on `TERM_PROGRAM_VERSION` ≥ 1.80, the release that implemented the protocol. An unreported or older version stays on half-block, for the same reason Windows Terminal sixel stays off without a probe answer: emitting the escape to a build that does not understand it sprays raw bytes across the UI.
- **WezTerm uses sixel without a successful Kitty reply.** To enable Kitty graphics, set `enable_kitty_graphics = true` in WezTerm. Kunai needs a successful reply even when `KUNAI_IMAGE_PROTOCOL=kitty` is set.
- **Half-block is the universal floor.** It decodes in-process and needs no external binary, which is what makes posters work on Windows at all — `chafa` is effectively never installed there.
- **Graphics geometry** uses XTWINOPS after Ink enters raw input mode and again on SIGWINCH. A `CSI 16 t` cell report takes precedence over the `CSI 14 t` text-area pixel dimensions divided by the current grid. The input facade consumes these replies even when mouse tracking is disabled. Without a usable report the existing 10×20 pixel estimate applies. Measured cell dimensions participate in poster request and render-cache identity; half-block still uses two pixels per cell row.
- **Graphics fit** prepares Kitty, Sixel and iTerm2 source pixels inside the measured cell rectangle while preserving aspect ratio. With a measured rectangle, iTerm2 draws the prepared PNG at its pixel dimensions. Sixel encodes against the same bounds used for preparation.
- **Ink app shell**: graphics overlays reserve a blank measured Ink rectangle. They use absolute cursor movement after Ink frames and apply Yazi's three-move ConPTY workaround on Windows. Direct Kitty uploads only after a pane is measured and places its image with `a=p`. Moving releases the old placement but keeps the upload. Removal, replacement, and shell exit explicitly delete the owned image ID.
- **Frame changes**: every renderer runs under Ink's incremental rendering. Sixel and inline images live in the cells, so `frame-damage.ts` wraps stdout and cuts each changed line at the pictures on it (`ESC[nX` and a column move instead of `ESC[K`). A picture is therefore sent once, and again only when text really lands under it or the whole frame is redrawn. A new picture waits for the frame that clears its place. One that leaves is erased at once, because Ink believes those cells were always blank. One that moves triggers a full repaint.
- **Wide artwork**: only Kitty and Ghostty can put a picture behind text (`stage/stage-backdrop.tsx`). Every other picture terminal gets the same artwork in a pane beside the words (`stage/stage-art.tsx`), cropped and faded into the page colour in process by `fadedPoster`. `stageArtBeside` gives the pane and the text width for all pages.

Details live in `apps/cli/src/image/capability.ts`.

## Environment variables

| Variable                | Purpose                                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `KUNAI_POSTER`          | `0` / `false` disables poster flows                                                                                                                    |
| `KUNAI_PET`             | `off` retires the companion; `glyph` pins it to 🦊 (never half-block). Per-run pin — the stored toggle is config `companionPet` via `/pet` or settings |
| `KUNAI_IMAGE_PROTOCOL`  | Force or constrain renderer (see capability module)                                                                                                    |
| `KUNAI_IMAGE_DEBUG`     | `1` enables `[kunai:image]` debug lines                                                                                                                |
| `KUNAI_IMAGE_PROBE`     | `0` / `false` skips the startup graphics probe (falls back to name heuristics)                                                                         |
| `KUNAI_IMAGE_TRANSPORT` | `file` / `direct` / `auto` — how Kitty pixel data reaches the terminal (see below)                                                                     |
| `KUNAI_IMAGE_TMUX`      | `0` disables Kitty passthrough in tmux                                                                                                                 |

### `KUNAI_IMAGE_TRANSPORT`

Kitty accepts pixels either inline through the PTY (`t=d`, base64 chunks) or as a
temp file it reads and deletes (`t=t`). File transmission skips the PTY entirely
and skips compression, so it is markedly faster — but Kunai sends `q=2`, which
suppresses error replies, so a terminal that does not implement `t=t` fails
**silently** and simply never draws the poster.

Auto-detection therefore only uses files where support is documented: local
kitty and Ghostty, never over SSH (the terminal cannot see our filesystem) and
never inside tmux/screen. Everything else — including terminals that answer the
probe on an unknown name — uses chunks, which work anywhere the protocol works.

Set `direct` to force chunks (the fix if posters silently fail to appear on a
kitty-compatible terminal), or `file` to force the fast path. Invalid values fall
back to auto with a debug line. tmux always uses chunked transmission, including
when `file` is requested. Each chunk and delete is wrapped in tmux passthrough,
while the Unicode placeholders travel through the normal text grid.

## Kanna on the screen

In a local Kitty or Ghostty window of at least 50 by 18 cells she walks about
instead of sitting in a slot. `KannaRoam` is mounted once, at the root, and
`CompanionHost` draws no picture while it runs.

- **What she wants** comes from the shared state machine in
  `packages/design/src/kanna`, the same one the site uses.
- **Where she may stand** is read, not declared. `kanna/screen.ts` walks the tree
  Ink has just drawn and finds edges with clear cells above them, so no screen
  has to know about her. A title drawn at several times its size reports that
  through `titleScaleOf`.
- **Drawing her** is `kanna/painter.ts`. A strip is transmitted once. A step is one
  `a=p` with a source rectangle and `z=-1`: above painted cells, below letters.
  Sitting and sleeping are terminal animations, so they write nothing.
- **She yields to typing.** A key puts her next step off by 60 ms.
- `terminal-pictures` tells her when Ctrl+L has freed everything. Exit and unmount
  delete what she sent.

Tmux, SSH, a small window and the terminals below keep the sprite in its slot.

## The companion sprite

Where she does not walk about, Kanna is still the one image in the shell that is
not a poster, and on Kitty and Ghostty she does not go through the poster pipeline. `app-shell/kanna-sprite.ts`
owns her and `image/kitty-animation.ts` builds what it sends.

**Placed by text.** Ink erases and redraws its whole frame on every render, so
`repaintAfterInkRender` stays `true` and anything positioned by the cursor is
wiped or misaligned by the next keystroke. She is transmitted with `a=t` (never
`a=T`), given a virtual placement (`a=p,U=1`), and handed to Ink as a block of
placeholder cells naming the image id. The cells are ordinary text: Ink moves,
scrolls and repaints them, and the terminal draws her wherever they land. Every
command carries `q=2`, because a reply would arrive on stdin and be read as
keystrokes.

**Animated by the terminal.** Each pose ships a strip of drawings and a loop
(`brand/pets/<pose>.strip.png`, `motion.json`). The first drawing is the
transmit; each later beat is one `a=f` frame, and `a=a,s=3,v=1` sets the loop
running. After that the terminal owns the clock: a blink costs no render and no
bytes. Two details make the frames small and correct:

- A beat showing a drawing seen earlier copies the frame that already holds it
  (`c=<frame>`) with a one-pixel patch that changes nothing. A new drawing is the
  first frame plus the rectangle that differs. A blink is ~2.5 KB for the whole
  loop where whole frames would be ~14 KB.
- Frames are written over their base (`X=1`), not blended, so a pixel that turns
  transparent actually clears.

Kitty 0.51 and Ghostty 1.4 both play this through a virtual placement. Reduced
motion sends the one drawing and no frames.

**Sized from the measured cell.** `kannaSlot` takes the cell size the mouse
session measured and makes the slot as many columns as it takes to be at least
as wide as it is tall; the strip is resized natively to exactly the slot's
height in pixels. The terminal therefore draws her one source pixel to one
screen pixel. Resizing the whole strip in one pass gives every drawing the same
scale and sampling phase, which is what lets an unchanged pixel drop out of a
frame delta.

**Transport.** Raw RGBA deflated (`f=32,o=z`), measured smaller than the
equivalent PNG for every pose (about 15%). On a local kitty or Ghostty a
payload of 16 KiB or more goes by temp file (`t=t`) and never crosses the PTY;
SSH, tmux and small patches are chunked. All chunked uploads — hers and the
posters' — queue through `withKittyStream`, because continuation chunks carry no
image id and two uploaders writing in each other's gaps splice their images.

**Lifetime.** One upload per pose and pixel size, shared by every surface
showing her. When the last surface lets go every id is deleted (`a=d,d=I`); the
same happens on Ctrl+L (`onPicturesLost`) and on process exit. Image ids come from the
poster renderer's counter (`allocKittyImageId`) — ids are a terminal-wide
namespace.

**Everywhere else.** iTerm2, WezTerm and Sixel terminals draw `<pose>.png`
through the ordinary measured overlay, still. A Sixel encode of her at terminal
size measured 6-10 ms per pose, once, then cached. Terminals with no graphics
protocol get the glyph and the line; half-block is never used for this art.

To look at her on a real terminal, with Ink repainting underneath:

```sh
bun run --cwd apps/cli test/harness/kanna-gallery.tsx
```

`apps/cli/test/agent/kanna-presence.test.ts` runs the real `main.ts` under a PTY
as if inside kitty and asserts the bytes: which commands, how many frames per
pose, none at all with her off or in plain mode, and a delete for every id on
exit.

## Tools

Posters need no external binary. Every renderer consumes one natively prepared
image; half-block is the universal in-process floor. `chafa` and ImageMagick
were retired, and `jpeg-js` is test-support only.

The terminal deletes a file once it has read it. What it leaves is removed after
30 seconds or when Kunai closes. `infra/fs/stale-temp-files.ts` runs after startup
and removes what an earlier run could not: picture files older than ten minutes
and playback folders older than two days.

## App-shell `PosterResult` kinds

- **`kitty`**: Kitty graphics protocol + placeholder grid for Ink layout.
- **`sixel`**: In-process encoded pixels + dimensions and a named overlay id;
  `SixelPosterPane` reserves/measures the Ink rectangle and the overlay manager
  writes the payload after the frame.
- **`text`**: in-process block output as placeholder text. Quarter blocks draw four corners in a cell with two colours; the old Windows console and the Linux console have no font for them and get half blocks. A clear pixel stays the page, never the text colour. Covers terminals and multiplexers without usable graphics support.
- **`none`**: Silent skip; UI shows “Poster unavailable” when appropriate.

In Ink, browse and playback companion panes both render `placeholder` for **`kitty`** and **`text`**; only **`none`** (or missing URL while loading) shows the unavailable copy.

## Source disk cache

Remote poster source bytes are cached under the platform cache directory in
`poster-sources`, keyed by URL, fetch width, and protocol. The disk cache is
best effort; corrupt or unreadable entries fall back to acquisition. Each write
prunes oldest entries until both limits hold: 150 files and 64 MiB. Pruning
counts successful removals without shortening the list being traversed, so it
also recovers from a backlog left by another session.

## Offline thumbnails

Downloads persist the title poster URL and cached IntroDB/AniSkip timing in `download_jobs`.
When offline artwork caching is enabled and a poster URL exists, the download service caches
the poster as a local sidecar preview next to the completed video using the pattern:

```text
Title - S01E01.mp4
Title - S01E01.thumbnail.jpg
```

The offline library chooses previews in this order:

1. Cached local poster artwork path.
2. Persisted poster URL.
3. Text-only shelf details.

Artwork caching is post-completion and best effort: Kunai fetches the persisted poster URL,
writes the sidecar atomically, then records `thumbnail_path`. Missing poster metadata, disabled
offline artwork caching, failed artwork fetch/decode, missing terminal graphics support, or a tiny
terminal must degrade to text without blocking playback or marking the download failed. Kunai does
not require or spawn `ffmpeg` for normal playback or offline artwork.

## Pictures Kitty and Ghostty hold

An upload is the expensive part, and the terminal keeps it for as long as we like. So a
picture goes up once, and closing a page, scrolling or resizing only stops showing it.

- **Never delete all.** `a=d,d=A` skips virtual placements, which is every poster. It looks
  like a cleanup and leaks each one until the terminal hits its own limit (320 MB in Kitty).
  Delete by id with `d=I`.
- **A resize sends nothing at first.** A poster keeps its picture, cropped if its pane got
  smaller. The backdrop is placed again over the new size under the same number, which
  replaces the old placement with no gap. Once the window has been still for 150 ms, one
  sharper backdrop is made. `KittyOverlayImage.kept` tells the overlay manager that it may
  take the picture off the screen but not free it.
- **On screen is safe.** `showPicture(id)` counts the places showing a picture. The store
  passes over those when it makes room.
- **Ctrl+L** is the only thing that sends everything again. Settings and page changes do not.
- Unsupported or invalid image bytes degrade to text instead of starting another program.

## The text after a resize

Kitty wraps old rows when a window gets narrower, which moves the cursor and leaves the
wrapped halves on rows Ink takes for blank. Ink writes only the lines it thinks changed, so
they stayed. `useWholeFrame` (`shell-screen-clear.ts`) erases before Ink's first frame at a
narrower size, and draws the whole frame once more when the window stops. It goes through
Ink's own `write`, so the erase and the frame reach the terminal as one update.

## Manual Ghostty / Kitty smoke (not CI)

Use the opt-in `bun run smoke:posters -- --terminal kitty` for the offline
fixture path. Use `--terminal tmux` to wrap the run in a private tmux server,
`--terminal foot`, `--terminal xterm` or `--terminal konsole` for Sixel,
`--terminal wezterm` for direct Kitty placement, or `--terminal current` to
use the open terminal. This command requires a source checkout. The harness drives the real CLI, captures the PTY
transcript, checks printable text for graphics escapes, and captures screenshots
when supported. The [release smoke plan](../.plans/poster-protocol-release-smokes.md)
records the live evidence and remaining terminal coverage.

For the post-play flow, smoke locally in Ghostty or Kitty:

1. `KUNAI_IMAGE_DEBUG=1 bun run dev` — confirm capability line shows `kitty-native`.
2. Play any title with a poster, finish playback → post-play wide (≥120 cols).
3. Expect: the title's wide artwork **and** up to 3 discovery posters visible together (no blank slots racing).
4. Change selection / leave post-play — no ghost images left on the browse screen.
5. Confirm the same flow on a machine without poster helper binaries; JPEG and
   WebP preparation must remain in-process and invalid artwork must degrade to
   the visible text-only state.

## Manual Windows Terminal Sixel smoke (not CI)

Use Windows Terminal 1.22+ and force the path with
`KUNAI_IMAGE_PROTOCOL=sixel bun run dev`:

1. Hold Up/Down through search or history results. The prior poster should be
   erased while the selection is moving, not repeatedly flash over the new row.
2. Rest on a new title. Its poster should appear once in the same fixed slot;
   no pixels from the prior title should remain around it.
3. Resize while a poster is visible. The image must follow the measured slot
   without overwriting the adjacent list.
4. Exit the surface and the app. No Sixel pixels should remain in the primary
   terminal buffer.

## Debugging

1. Set `KUNAI_IMAGE_DEBUG=1` and watch stderr for `[kunai:image]`.
2. Use `/diagnostics` (or About) to see the active image renderer, protocol,
   terminal, and native preparation outcome.

## Tests

- `apps/cli/test/unit/image.test.ts` and `apps/cli/test/unit/image/capability-probe.test.ts` — capability detection and probe routing.
- `apps/cli/test/unit/image/native-image.test.ts` — native JPEG/WebP/PNG preparation and failure bounds.
- `apps/cli/test/unit/app-shell/poster-renderer.test.ts` — renderer result kinds under mocked capabilities.
- `apps/cli/test/unit/app-shell/image-pane.test.ts` — cache key segregation by renderer + existing poster URL helpers.
- `apps/cli/test/unit/app-shell/terminal-pictures.test.ts` — what is freed, when, and never by a delete-all.
- `apps/cli/test/unit/app-shell/use-poster-preview.resize.test.tsx` — a resize deletes nothing.
- `apps/cli/test/unit/app-shell/shell-screen-clear.test.ts` — the whole frame after a resize, and Ctrl+L.

Run:

```sh
bun run --cwd apps/cli test:file test/unit/image.test.ts
bun run --cwd apps/cli test:file test/unit/image/native-image.test.ts
bun run --cwd apps/cli test:file test/unit/app-shell/poster-renderer.test.ts
bun run --cwd apps/cli test:file test/unit/app-shell/image-pane.test.ts
bun run --cwd apps/cli test:file test/unit/app-shell/terminal-pictures.test.ts
```
