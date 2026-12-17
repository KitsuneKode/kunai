---
status: current
lastReviewed: "2026-12-01T06:40:19Z"
---

# FMHY Video Refresh — Provider Backend Intake Judgment (2026-12-01)

> Agent-facing (L3). Never linked from published docs. This refreshes
> `2026-11-27-fmhy-candidate-survey.md`; it does not replace the batch intake
> dossiers or live mpv evidence.

## Scope and method

Resurveyed `https://fmhy.net/video` on 2026-12-01, then lightly probed the new
or changed frontends with plain HTTP and static bundle inspection. No CAPTCHA,
Turnstile, proof-of-work, login, or anti-bot gate was bypassed. Bundle secrets,
API keys, and signed stream URLs are intentionally omitted.

The selection rule is unchanged: implement **one adapter per independent backend
family**, not one adapter per FMHY frontend. A good candidate must add coverage,
capability breadth, speed, or resiliency that the current roster does not already
have, and it must eventually prove real mpv decode plus correct episode/subtitle
behavior. FMHY popularity is only intake evidence, not production evidence.

## What changed on FMHY since 2026-11-27

- **Atlantic is still the most important movie/TV intake target** and appears at
  the top of the current Stream Aggregator list.
- **ShuttleTV is newly prominent** and live at `/watch/{tmdbId}`, but static
  bundle inspection did not reveal a direct stream contract. It references
  `cinesrc.st` for downloads and `cineflix.st` analytics/migration infrastructure.
  Treat as unmapped until a network capture proves the playback path.
- **Catflix is new** and live. Bundle inspection shows it is a movie-web/P-Stream
  fork backed by the zstream/cinecat ecosystem, with 4K/multi-audio/subtitle
  ambitions. Its best browser sources depend on extension/desktop-app/Febbox
  paths, so it is high-upside research, not a ready production adapter.
- **SweetFox/111flix are not independent backends.** SweetFox is valuable as a
  backend map because it embeds VidBolt, VidLink, VidOra/Atlantic, VidUp, and the
  PunkFlix/VidGold family. 111flix is live, but bundle inspection showed TMDB and
  social/presence infrastructure, not a distinct stream backend.
- **Sleepy is another movie-web/P-Stream fork** using `dream.sleepy.lat` and
  `hush.sleepy.lat` with Turnstile. It is the same ecosystem class as Catflix,
  not a second independent win.
- **Kaizoku and Itasha serve the same application bundle** and therefore are not
  independent of each other. Their stream backend remains unmapped.
- **Lightflix is low priority**: bundle evidence includes VidLink-specific
  progress handling, Turnstile, and a popunder host. Even if it works, it is not
  clean backend independence.
- **CineLite and Koddo timed out from this network; Plyx and Way2Movies Anime
  answered Cloudflare 403; EE3/RIPS redirect to login.** None are intake-ready.
- New anime frontends `anv`, `animeY`, `AniGato`, `Itasha`, and `Way2Movies
  Anime` need capture evidence before they can outrank the already-known direct
  backends. AniGato visibly uses `1337embed.wtf`; that may become a cross-media
  embed-backend research thread, but it is not yet a proven independent provider.

## Movie/TV intake order

### 1. Atlantic / VidOra / `hls.lol` — build next, but capture-first

**Why:** best combination of FMHY confidence, capability breadth, and synergy
with existing code. FileSuN already uses Atlantic's public lookup for one slot,
so a general Atlantic adapter can expand server/backend coverage instead of
starting from zero. FMHY advertises 4K, dual audio, external subtitles, and low
ad friction.

**Blocker:** the generalized stream path is signed/obfuscated. Do not guess it.
Capture a real browser/network trace or finish the existing reverse-engineering
thread, then implement only the reproducible direct-HTTP subset.

**Expected gain:** more movie/TV server diversity and subtitle/audio depth;
possibly repairs the conceptual backend family that FileSuN currently exposes
only narrowly.

### 2. VidFast — best lower-risk independent backend

**Why:** previous intake evidence showed a live independent 4K backend with
multi-audio/subtitle potential and only medium crypto/porting effort. It is not
just a skin of the current roster.

**Blocker:** rotation/crypto canary must be implemented honestly. It should not
jump the queue ahead of Atlantic because Atlantic has higher capability and
existing partial integration.

### 3. Catflix / zstream / movie-web provider ecosystem — high-upside research spike

**Why:** this is the largest missing capability ecosystem: broad source coverage,
4K ambitions, multi-audio, external subtitles, skip/chapter infrastructure, and a
server-side scraping heritage. The public `@movie-web/providers` package proves
the ecosystem can run server-side, although the package snapshot is stale and
Catflix may be running a newer private fork.

**Blockers:**

- Catflix is very new and operationally unproven.
- Best browser sources are explicitly extension/desktop-app/Febbox-token paths.
- The default built-in proxy path is presented as lower quality.
- A Kunai implementation must not pretend a browser-extension source is a normal
  direct provider.

**Correct next step:** time-boxed research spike, not production registration.
Prove one no-login, no-extension source end-to-end through server-side scraping
and real mpv decode. If that fails, stop.

### 4. PunkFlix / VidGold family — best dub breadth, high gate risk

**Why:** one family covers ArrowTV/Cinezo/FlikHub/VidQueen/VidGold/VidMario and
previously showed the broadest non-English dub breadth in the movie/TV survey.

**Blocker:** Turnstile/Cap/loader evidence. It becomes attractive only if a
non-interactive stream resolution path is proven. Never implement multiple
frontends as separate providers.

### 5. VidUp — useful independent tail backend

**Why:** independent infrastructure and medium difficulty from the prior survey.

**Role:** tail resilience, not a lead provider. Build after Atlantic/VidFast or
after the Catflix spike if the spike fails quickly.

### 6. ShuttleTV / Cinesrc — watchlist, capture required

FMHY prominence makes it worth mapping, but current evidence is insufficient.
The `/watch/{tmdb}` page is live; the playback backend is not yet identified.
Do not implement from guesses.

### 7. MovieBox/Aoneroom — strategic but capture/region-gated

Still the best theoretical non-Western dub/subtitle expansion. It remains a
capture problem, not a coding problem. Do not prioritize it over direct backends
until search+play are proven with reproducible headers/signing.

## Anime intake order

Kunai already implemented the previous wave-one winners: **AniLight, Anidap, and
AnimeParadise**. That means raw provider count is no longer the main anime
problem. The next providers must add a distinct spectrum or reliability class.

### 1. AniZone direct — best next independent anime backend

**Why:** self-hosted origin used downstream by other aggregators, live without
Cloudflare in prior evidence, clean subbed 1080p lane. Implementing it directly
reduces dependence on Anidap's `vee` indirection.

**Trade-off:** sub-only. It should be a resilience provider, not the lane lead.

### 2. WCO — best spectrum expansion

**Why:** classic anime, cartoons, and English-dub depth are different from the
current AniList-centered roster. This is the clearest “different spectrum”
candidate rather than another redundant sub/dub aggregator.

**Trade-offs:** legacy scraping, mirror churn, some paywalled objects, weaker
metadata identity. Needs careful classification and a narrow direct adapter.

### 3. AnimeOnsen — stable reliability fallback

**Why:** old independent infrastructure, clean API shape, native ASS subtitles,
and a different failure domain.

**Trade-offs:** 720p cap and sub-only. This is a fallback for correctness and
stability, not a quality lead.

### 4. AnimePahe direct — high value but region/CF gated

**Why:** canonical high-quality hardsub source and the real origin behind several
proxy lanes.

**Blocker:** Cloudflare managed challenge from tested egress. Needs either a
reliable relay region or a reproducible direct path. Do not bypass the gate.

### 5. AniXo — subtitle breadth watchlist

**Why:** broad subtitle-language evidence and sub/dub embeds.

**Blocker:** edge defense on the actual stream proxy. Promote only if the signed
stream resolution is understood and reproducible.

### 6. `anv`, `animeY`, AniGato/1337embed, Kaizoku/Itasha — unproven new intake

These are not rejected, but they have not earned implementation slots yet. Each
needs a capture-backed backend map first. In particular, Kaizoku and Itasha are
the same frontend family, and AniGato's visible backend is an embed aggregator
rather than proof of origin infrastructure.

## Current roster ordering judgment

### Movie/series

The current committed order after Videasy retirement is:

```text
vidlink → movy → rivestream → vidrock → vidbolt → filesun
```

That order is not evidence-optimal. Based on the latest real mpv evidence:

- `vidlink` — playback proven; keep lead.
- `vidbolt` — playback proven, multi-server, richer audio/subtitle evidence.
- `movy` — playback proven.
- `rivestream` — playback proven once, but later sweep timeout means instability.
- `filesun` — no positive evidence from this network (HTTP 403), but not proven
  dead globally.
- `vidrock` — resolves but mpv exited before decode; weakest active evidence.

Recommended safe order until repeated latency measurements exist:

```text
vidlink → movy → rivestream → vidbolt → filesun → vidrock
```

This is the revision-14 ordering PR: VidBolt moves ahead of the negative or
inconclusive tail, while VidRock moves last. It deliberately does not reorder
the three playback-proven Movy/Rivestream/VidBolt lanes by intuition. If repeated
time-to-first-frame evidence shows VidBolt is faster, promote it behind VidLink
in a later revision.

### Anime

Current committed order:

```text
hianime → kickassanime → animegg → miruro → anilight → anidap → animeparadise → allanime
```

PR #901's direction is right for AniLight/Anidap/AnimeParadise and Miruro, but
its reason for demoting AnimeGG is stale: AnimeGG later passed real mpv playback
with 32 decoded frames. Do not treat it as evidence-free.

Recommended working order until latency measurements exist:

```text
hianime → kickassanime → anilight → anidap → animeparadise → animegg → miruro → allanime
```

Open question: AnimeGG may deserve to move ahead of AnimeParadise if direct MP4
startup is consistently faster, but that requires time-to-first-frame evidence,
not intuition.

## What is still missing before “10 healthy providers” is real

1. **Latency history.** The matrix and capability audit now record resolve,
   probe, mpv total duration, and mpv time-to-first-decoded-frame. What is still
   missing is repeated multi-run history; do not reorder providers from one fast
   or slow run.
2. **Episode correctness.** Playback fixtures now move beyond episode 1 for
   the regular anime rows and retain One Piece E1159 as the high-numbered case.
   What remains unproven is season/absolute-numbering correctness and semantic
   confirmation that the decoded video is the intended episode rather than an
   off-by-one neighbor.
3. **Subtitle/audio correctness.** The playback verifier now attaches external
   subtitle URLs the same way production does and records mpv's decoded
   audio/subtitle track inventory. What remains unproven is language correctness
   of the selected track against the user's requested sub/dub preference.
4. **Seek and sustained playback.** The playback verifier now requires an
   acknowledged midpoint seek and decoded frames after that seek. What remains
   missing is sustained 60–120 second playback evidence.
5. **Multi-region classification.** Separate provider death from local ISP,
   Cloudflare, CAPTCHA, and hosted-runner egress failures.
6. **Persistent health history.** One run cannot support ordering decisions.
   Store trend history and compare regressions over time.
7. **Backend-family accounting.** FileSuN is an Atlantic-lane slot, not proof
   that the whole Atlantic family is healthy. Aggregator frontends must collapse
   to one backend family in the matrix.
8. **Intake evidence discipline.** No provider should enter production on FMHY
   rank, homepage reachability, or a resolved-but-unplayed URL.

## Intake definition of done

A candidate is production-ready only when all of these are true:

1. Backend family and duplicate frontends are mapped.
2. Direct HTTP resolution works without browser automation, login, CAPTCHA, or
   Turnstile bypass.
3. Search/catalog/episode identity is correct for at least movie, series, or
   anime lane fixtures as applicable.
4. Real mpv decodes the requested frame budget locally.
5. For episodic lanes, episode 1, episode 2, and one non-trivial episode-number
   case pass; movie-only candidates are exempt.
6. Subtitle/audio behavior is verified where claimed.
7. A middle seek decodes successfully.
8. The provider is represented in the matrix, sweep, docs metadata, relay
   decision, cache-key tests, and fallback-order tests.
9. Rotation/canary coverage exists for crypto or signed-path providers.
10. Failure classification distinguishes provider drift from network/region.

## Bottom line

The next movie/TV work should be **Atlantic first, VidFast second, and a
time-boxed Catflix/zstream research spike third**. PunkFlix/VidGold is the next
capability-rich target only if its non-interactive path is real. ShuttleTV is a
watchlist item until capture evidence exists.

The next anime work should not be raw provider count. It should be **AniZone,
WCO, AnimeOnsen**, plus episode/subtitle/seek correctness. AnimePahe and AniXo
remain valuable but gated. The bigger immediate reliability win is proving and
ordering what Kunai already has.
