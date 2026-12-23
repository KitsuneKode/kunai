# Kunai fox

Illustrated kitsune stills for docs, banners, OG, and the CLI companion. These are the A/B/C masters, not a traced stand-in.

| pose    | batch still | meaning                    |
| ------- | ----------- | -------------------------- |
| `wait`  | Operator A  | empty, waiting, sidebar    |
| `go`    | Courier B   | search, loading, install   |
| `watch` | Watcher C1  | 404, docs hub, mischief    |
| `idle`  | Watcher C2  | home, OG, nav, default pet |

Site stills: `apps/docs/public/brand/fox/`. Banners: `kunai-fox-banner.tsx`. Raster masters: `.reference/design/brand/ip-as-logo-batch/`. Export with `bun .reference/design/brand/export-fox-assets.ts` then rebake `generated-mascot.json`.

The blade mark (`kunai-mark.tsx`) stays on favicons and badges, and the nav loads the dedicated
128px `nav.webp` rather than a pose still — the sheet draws that view as a head-and-shoulders bust
for this job, because cropping a standing pose down to 28px puts her eyes on the bottom edge. CLI
chrome stays `🦊 Kunai`. `KUNAI_PET=off` retires the companion; `KUNAI_PET=glyph` pins it to the
unicode glyph.

Stills are cut to alpha and quantized by the export script. They must never be shipped as the opaque
masters: those carry a solid `#1c1620` plate that shows as a lighter box on the hero and a dark box
over a light terminal background.

## Living on the page

She is one element that walks along the real edges of a page. What she wants, where her feet are and
which frame to draw is decided in `packages/design/src/kanna`, which the terminal uses too.

| file                                  | owns                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `packages/design/src/kanna/brain.ts`  | pure: events in, action out, on a clock and dice the host hands her        |
| `packages/design/src/kanna/keeper.ts` | the one loop: a frame while she moves, a timer while she rests, or nothing |
| `lib/kanna/ledges.ts`                 | which edges she may stand on, clear of every word, picture and control     |
| `lib/kanna/roam.ts`                   | drawing her, pointer and touch, giving everything back when she goes       |
| `lib/kanna/bedtime.ts`                | whether she is in bed, and what she remembers                              |
| `lib/kanna-frames.json`               | frames, speed and baseline of each strip in `public/brand/kanna/`          |
| `components/brand/kanna.tsx`          | loads her once the page is idle; her place on the footer; the bed button   |

- Her legs advance by **distance travelled**, never by a timer. `STRIDE` in `brain.ts` is measured from
  the drawn paws. Measure it again when a walk or run strip is redrawn, or her feet will skate.
- She never swaps standing, sitting and lying down without the strip between them.
- To give her a new place to stand, add a selector to `EDGES`. It has to have a top edge people can see.
- Under `prefers-reduced-motion` her code is not loaded. She sits still on the footer.
- Strips face right. Facing left is a flip in CSS, not a second drawing.
