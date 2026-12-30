---
status: current
lastReviewed: "2026-12-29"
---

# Kaizoku dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

Two sources share one site and one client (`packages/providers/src/kaizoku/client.ts`).

|         | Kaizoku                                          | Kaizoku Films                                          |
| ------- | ------------------------------------------------ | ------------------------------------------------------ |
| Id      | `kaizoku`                                        | `kaizoku-films`                                        |
| Lane    | anime, by AniList id                             | films and series, by TMDB id                           |
| Adapter | `packages/providers/src/kaizoku/direct.ts`       | `packages/providers/src/kaizoku-films/direct.ts`       |
| Tests   | `packages/providers/test/kaizoku-direct.test.ts` | `packages/providers/test/kaizoku-films-direct.test.ts` |

## Contract

Plain JSON from `https://api.kaizoku.site`, with no login, challenge or key.

- Anime: `POST /api/streams/anime/sources/{anilistId}/resolve?sourceResponse=json` with
  `{ episode, audio: "sub" | "dub", failed? }`. The answer names one server and an attempt id.
  Sending that id back as `failed` returns the next server. Three servers are tried.
- Films: `GET /api/streams/movies/sources/{tmdbId}?type=movie|tv&season=&episode=&provider={server}`.
  The `POST …/resolve` route answers 409 to `failed` here, so each server is asked by name.
- `GET /api/site/providers` lists every server with its status.
- A server that is cooling down answers 429 with `COOLDOWN`. It is skipped, never retried.

Anime subtitle rows often say `Unknown`. The proxied address holds the real file name in base64
(`eng_3.ass`), and the language is read from it.

## Server order for films

Polaris is asked first and alone. Asked together with Neptune, the balanced start picked a 720p
Neptune stream over Polaris in 4K. The rounds after it ask two servers each.

## Independence

Polaris streams from `media.bikiniflix.xyz`, through Kaizoku's own proxy hosts. None of the other
film sources use it.

## Live evidence, 2026-12-24

`bun run --cwd apps/cli providers:sweep <id>`, twelve titles, a real mpv decode each:

- Kaizoku Films: 12 of 12, usually 13.8 s.
- Kaizoku: 11 of 12, usually 8.6 s. Solo Leveling timed out.

The network used for the test resets about half of the connections to `api.kaizoku.site` during the
TLS handshake. Kaizoku played 8 of 12 until the shared transport learned to connect again
(`packages/relay/src/pinned-transport.ts`, `connectAttempts`).

## Live verification, 2026-12-29

- **Root cause:** `pinned-transport.ts` does not retry `POST` requests after `secureConnect`, so `read ECONNRESET` on `POST /api/streams/anime/sources/{id}/resolve` failed immediately (baseline `10/12`, `5.3 s`: Attack on Titan and Death Note).
- **Fix:** `askForServer` in `packages/providers/src/kaizoku/direct.ts` retries once on `ECONNRESET` / `socket hang up` (never on HTTP 4xx/5xx/429 or aborted signals).
- **Measured after fix (`providers:sweep kaizoku`, two passes + 4 extra titles):**
  - Pass 1: **`11/12`**, median **`4.3 s`** (1× `read ECONNRESET` on Death Note).
  - Pass 2: **`11/12`**, median **`5.0 s`** (1× `read ECONNRESET` on A Silent Voice).
  - Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`): **`4/4`** (`4.0–5.6 s`).
- **Round 2 re-sweep (`61371cd35`):** **`12/12`**, median **`8.8 s`**.
