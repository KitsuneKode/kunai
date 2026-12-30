---
status: current
lastReviewed: "2026-12-30"
---

# Vumeto

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Playback follow-up (2026-12-30)

After a missing primary stream the resolver checks at most three alternate slots in parallel for up to 4.5 seconds. Only absolute HTTPS media links are eligible. Session headers stay on the same-origin resolve endpoint. The local sweep decoded four films and five episodes. Three titles still returned HTTP 503.

## Local playback check (2026-12-29)

The 12-title series sweep decoded 9/12 (typical wait 12.5 s). Casablanca,
The Lives of Others and Dark S3E8 each loaded the player page with HTTP
200, then returned HTTP 503 with an empty sources array on resolve.
This repeated the original three failures. There was no media URL on
which to try a different page address.

## Contract

[FMHY](https://fmhy.net/video) lists Vumeto for film and TV. The direct adapter uses TMDB coordinates and the player page’s own short-lived session header to request its source list. It rejects redirects on that request. The session header never goes to the CDN. The stream gate reads the HLS master once, checks media and keeps audio groups intact.

## Evidence and limits

Dune, Oppenheimer, Breaking Bad S1E1 and Severance S2E1 each decoded at least ten frames in the registered provider test on December 27. The earlier survey had lower coverage. This is a secondary option with variable startup. Confirm sustained throughput, subtitles and regional coverage separately. RiveStream can also use the Vumeto CDN.
The tests in `packages/providers/test/vumeto-direct.test.ts` use synthetic responses for invalid sessions, HTTP failures, episode identity, media validation and header isolation.
