---
status: current
lastReviewed: "2026-12-30"
---

# Anime Salt

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Contract

[Wotaku](https://wotaku.wiki/nonen/indian) lists this multi-language anime catalog.
The direct adapter uses a normalized title slug with a positive season and episode.
It requires both the exact episode URL from the page metadata and a matching series heading before requesting the Ravok player.
Mismatched pages, redirects, missing embeds and denied segments fail closed. Audio and subtitles come from the shared player reader.

## Catalog move and alternate paths (2026-12-30)

The old .cx host redirected episode requests to animesalt.pw. The adapter now uses that origin directly and continues to reject redirects.
Only a missing first-season path with a known release year triggers a second lookup.
A film must match the requested year, title with the movie qualifier and canonical URL.
A series must match the heading, year and canonical URL. A shorter name requires an explicit link to that first-season episode.
For absolute numbering, a single season range must include the requested episode. Preserve the absolute number in the resulting URL.
A matching page can still lack a supported player.

## Evidence and limits

Naruto, Frieren, Attack on Titan and Spy x Family episode one each decoded at least ten frames with mpv on December 27. The sample did not verify long playback, dubs, subtitles or later seasons. Different series with identical titles remain a risk. This route avoids the intermediate AnimeLok lookup but depends on the same video host as AnimeLok and PirateXPlay.
The regression cases in `packages/providers/test/animesalt-direct.test.ts` cover episode mismatch, title mismatch and a denied segment.

## Live verification (2026-12-29)

- **Fixes:**
  1. Shared Ravok HTTP 403 fixed in `packages/core/src/stream-target-guard.ts` (alternate vetted IP family retry once on HTTP 403).
  2. `fetchEpisodePage` in `packages/providers/src/animesalt/direct.ts` retries once on `ECONNRESET` / `socket hang up` (never on HTTP errors or aborted signals).
- **Measured after fix (`providers:sweep animesalt`, two passes + 4 extra titles):**
  - Pass 1 (after IP-family fix, before ECONNRESET retry): **`5/12`**, median **`8.9 s`** (baseline `0/12`: 5× HTTP 403, 3× ECONNRESET, 4× 404).
  - Pass 2 (after both fixes): **`7/12`**, median **`8.6 s`** (0× HTTP 403, 0× ECONNRESET; remaining 5 are HTTP 404: One Piece, Demon Slayer, Cowboy Bebop, Mushi-Shi, A Silent Voice).
  - Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`): **`2/4`** (`7.8–8.4 s`; Steins;Gate and Your Name. returned HTTP 404).
