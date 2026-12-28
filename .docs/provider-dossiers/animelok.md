---
status: current
lastReviewed: "2026-12-29"
---

# AnimeLok

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Scope and network contract

[Wotaku's Indian list](https://wotaku.wiki/nonen/indian) includes AnimeLok.
The resolver requests the server list using an explicit AniList ID and a positive episode number.
It accepts only a Ravok video on the AnimeSalt entry. Other embeds are unsupported.
The Ravok request uses the catalog origin and the shared player reader used by PirateXPlay.
No account or relay is required. An outage at Ravok can affect both catalogs.

## Inventory and fallback

Preserve the full HLS master for audio selection. Language and height come from the playlist,
and caption tracks come from the player page. Treat missing tracks as unknown. A blocked
segment or missing server falls through to another provider. This is a secondary source.

## Evidence and limits

On December 26 Naruto E1 passed two headless 30-frame checks. One Piece E1000, Frieren E1
and Spy x Family E1 did not pass the follow-up sweep. A missing embed, regional restriction
or server refusal can prevent playback. The sweep alone cannot distinguish these causes.
Recheck with `providers:check animelok` and `providers:sweep animelok` in the CLI package.
Synthetic regression cases in `packages/providers/test/directory-sources.test.ts` cover
episode identity, untrusted embed hosts and blocked media. No sustained playback, audio or
subtitle synchronization claim is made.

### Live verification (2026-12-29)

- **Shared HTTP 403 root cause fixed:** Fixed in `packages/core/src/stream-target-guard.ts` by trying the alternate vetted IP family once on HTTP 403 (Ravok binds `md5=` tokens to the requesting IP family).
- **Measured after fix (`providers:sweep animelok`, two passes + 4 extra titles):**
  - Pass 1: **`8/12`**, median **`6.7 s`** (baseline `0/12`, 8× HTTP 403).
  - Pass 2: **`8/12`**, median **`6.6 s`** (0× HTTP 403; misses: One Piece, Cowboy Bebop, Mushi-Shi, A Silent Voice have no playable Ravok stream).
  - Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`): **`3/4`** (`7.1–7.4 s`; Steins;Gate has no playable Ravok stream).
