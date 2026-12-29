---
status: current
lastReviewed: "2026-12-29"
---

# Anime Salt

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Contract

[Wotaku](https://wotaku.wiki/nonen/indian) lists this multi-language anime catalog.
The direct adapter uses a normalized title slug with a positive season and episode.
It requires both the exact episode URL from the page metadata and a matching series heading before requesting the Ravok player.
Mismatched pages, redirects, missing embeds and denied segments fail closed. Audio and subtitles come from the shared player reader.

## Evidence and limits

The original site returned a permanent redirect to `animesalt.pw` on December 29.
The adapter requests the new origin directly and still refuses further redirects.
A local sweep found five missing episodes and seven HTTP 403 responses during media checks.
No title qualified on this network. Recheck playback before promoting the new origin.

Naruto, Frieren, Attack on Titan and Spy x Family episode one each decoded at least ten frames with mpv on December 27. The sample did not verify long playback, dubs, subtitles or later seasons. Different series with identical titles remain a risk. This route avoids the intermediate AnimeLok lookup but depends on the same video host as AnimeLok and PirateXPlay.
The regression cases in `packages/providers/test/animesalt-direct.test.ts` cover episode mismatch, title mismatch and a denied segment.
