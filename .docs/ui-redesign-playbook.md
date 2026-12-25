---
status: current
lastReviewed: "2026-12-25T15:20:00Z"
---

# Kunai — UI Redesign Playbook

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Use this when executing the shell redesign, not when re-deciding it from scratch.

The product direction is already set by:

- [.docs/design-system.md](./design-system.md)
- [.docs/ux-architecture.md](./ux-architecture.md)
- [.archive/plans/persistent-shell-implementation.md](../.archive/plans/persistent-shell-implementation.md)

This file turns those decisions into implementation guidance for real UI passes.

## Design Skills To Apply

When working on terminal UX, use these lenses intentionally:

- `frontend-design`
  Use for full-screen composition, information hierarchy, responsive terminal layouts, and pane balance.
- `emil-design-eng`
  Use for reducing visual clutter, strengthening rhythm, and making dense interfaces feel premium without decoration theater.
- `make-interfaces-feel-better`
  Use for interaction polish, copy clarity, feedback timing, affordances, and state transitions.

These are execution lenses, not reasons to ignore the architecture docs.

## High-Level UI Direction

The shell should feel:

- keyboard-native
- details-first
- responsive and calm
- faster than a prompt chain
- richer than a plain list picker

The shell should not feel:

- like stacked forms
- like a wall of equally weighted text
- like a gimmick-driven terminal dashboard
- like multiple unrelated tools glued together

## Priority Order For Redesign Passes

1. mounted root shell
2. overlay host
3. header, status strip, footer grouping
4. details-first companion pane
5. stronger selected-state styling
6. image support inside the companion pane
7. motion and mascot polish

Do not start with mascot or animation polish before the shell structure is stable.

## Layout Rules

### Wide terminals

- left: searchable navigation list
- right: companion pane
- companion pane owns details and optional image preview

### Medium terminals

- top: navigation list
- bottom: companion pane
- diagnostics and help should overlay rather than split further

### Narrow terminals

- list and input remain primary
- companion pane collapses or becomes a toggled drawer
- image preview collapses before details do

## Information Hierarchy

### Header

Keep short:

- brand
- current mode
- provider
- title/episode context when relevant
- compact readiness or error state

### Main content

- browse results
- picker rows
- playback state
- setup blockers
- diagnostics only when explicitly opened

### Companion pane

Base content:

- title
- type and season/episode facts
- synopsis
- subtitle/provider/quality context
- recommended next action when relevant

Optional enhancement:

- poster or episode still

### Footer

- stable core actions first
- contextual actions second
- wrap cleanly
- never become one unreadable horizontal command sentence

## Visual Rules

- prefer Sakura rose/mint semantic accents with amber for caution and red only for actionable errors (see `.docs/design-system.md`)
- use badges sparingly and with consistent semantics
- selected rows need a clear active-state marker, not just slightly different text
- empty states and loading states should still feel designed
- avoid repeating the same information in three places unless each repetition serves a different role

## Motion Rules

- selection changes: immediate text response, no animation dependency
- overlays: subtle enter/exit only
- loaders: short, visible, non-blocking
- auto-next / playback return: stateful transition, not a hard jump
- reduced/performance mode must simplify all motion

## Mascot Direction

The fox should be:

- bounded
- state-driven
- occasional
- optional

The fox should not:

- overlap navigation targets
- delay interaction
- animate during rapid list navigation

Implementation path:

1. static identity
2. state-driven ASCII mascot
3. optional richer image/sprite path when supported

ASCII is the baseline fallback. Image/sprite support is enhancement.

## Image Support Direction

For pickers and browse:

- image support belongs in the companion pane
- selection updates text first
- image rendering is debounced and non-blocking
- hide the image before hiding critical text

Use:

- Kitty / Ghostty image protocol when supported
- ASCII/text fallback otherwise

Do not make the shell dependent on image support.

## VHS As UI E2E

Use VHS for:

- visual review of browse shell
- help and diagnostics overlays
- command palette discoverability
- before/after regression capture for redesign passes

Do not use VHS as the only behavioral test.
Pair it with:

- reducer tests
- integration tests
- fixture-driven provider tests

## Definition Of Done For A UI Pass

A UI redesign pass is not done unless it leaves behind:

- updated durable docs when interaction rules changed
- at least one deterministic behavior test seam
- a VHS tape or screenshot path when the change is heavily visual
- no new duplicate interaction models
- no new invisible one-off key behavior

## Kanna on the docs site

She walks along the visible edges of a page: windows, cards, code blocks, the footer. The site and
the terminal share one pure state machine in `packages/design/src/kanna`; `apps/docs/lib/kanna` holds
the page's side of it. `apps/docs/components/brand/README.md` lists the files.

- Her code loads after the page is idle, and only when she is up and motion is allowed.
- She may only stand where the air above an edge is clear of words, pictures and controls.
- Nothing of hers runs while she sleeps, is scrolled away, or the tab is hidden.
- "Send Kanna to bed" on the footer and in the docs sidebar is remembered. "Call Kanna" undoes it.

The footer lists the maintainer's other projects from `apps/docs/lib/workshop.ts` as plain links, to
their website when they have one. Every entry is a maintained repository, never a fork.

## The site outside the docs pages

Every page except `/docs` uses `apps/docs/components/layout/site-frame.tsx`: one bar, then
the page. The docs framework, its search dialog and its theme code load in
`apps/docs/app/docs/layout.tsx` and nowhere else.

The page is painted in the color of what you are watching: films gold, series teal, anime orchid,
YouTube leaf green, the same as in the app. `data-kind` on an element sets `--world` for everything inside it, and pink is kept
for Kanna and the main button. Text on a color is always ink. The tokens are in
`apps/docs/app/styles/tokens.css`, and `apps/docs/test/palette.test.ts` measures the contrast.
One shape repeats: the slanted cut, `--cut`.

The terminal on the home page is a pure reducer, `apps/docs/lib/demo/machine.ts`, drawn by
`apps/docs/components/demo/terminal.tsx`. Its pictures are ours or from Blender open films under
CC BY, credited in `apps/docs/lib/demo/titles.ts`. Never add a real poster or trailer.

Kanna has one mount, `apps/docs/components/brand/kanna.tsx`, in the root layout. Her paintings,
printed in ink on the four colors, are in `apps/docs/public/brand/kanna/prints/`; page heads and
share cards use them.

`bun run sponsors` in `apps/docs` writes the sponsors in `apps/docs/lib/sponsors.ts` into the README.

Every guide is also Markdown at its own address with `.md` after it. After a deploy,
`bun run indexnow` in `apps/docs` lists the pages that changed and `--send` tells the search engines
that use IndexNow. It needs `INDEXNOW_KEY` here and on the site. `bun run check:site` opens every page
as a crawler would. A page that reads a share picture must not load `sharp` when it starts:
`apps/docs/test/page-functions.test.ts` checks that. The owner's steps are in
[search-console.md](./search-console.md), and the page for each search in
[search-keywords.md](./search-keywords.md).
