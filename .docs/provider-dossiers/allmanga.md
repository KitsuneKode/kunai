---
status: current
lastReviewed: "2026-12-22"
---

# Provider: AllManga / AllAnime

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Live check (2026-12-22)

- Confirmed unchanged: `bun run test:live:allmanga-crypto` returned `diagnosis: "current"`, HTTP 200, `pinnedBuildId: "193"`, `pinnedEpoch: 5`, `liveEpoch: 5`, `epochsBehind: 0`. `allanime-demonslayer.smoke.ts` loaded 11 episodes for _Kimetsu no Yaiba_ and stopped at `AllAnime requires a captcha for stream sources from this network.` Not worked around.

## Live check (2026-11-28)

**Status: crypto current; catalog loads; stream playback still CAPTCHA-blocked.**
No constant changed. AllManga stays registered and moves to the end of the
default anime order (provider-defaults revision 12).

- Crypto: `bun run test:live:allmanga-crypto` returned `diagnosis: "current"`,
  HTTP 200, `pinnedBuildId: "193"`, `pinnedEpoch: 5`, `liveEpoch: 5`,
  `epochsBehind: 0`. The site answered, so this is not a DNS or transport
  outage.
- Catalog: production `listEpisodes` for show `B6AMhLy6EQHDgYgBF` (the May
  2026 Solo Leveling S1 id, AniList `151807`) returned 13 sub rows and 12 dub
  rows. The first sub label was `Episode 1 · Episode 25 - On to the Next
  Target`. That is a catalog response, not a decoded frame.
- Stream: one sub resolve of episode 1 returned `blocked` /
  `AllMangaCaptchaError` in about 3 seconds. No stream URL, probe, or PNG.
  Dub rows existed; the dub stream resolve was not sent after the captcha.
- Disposition: demote AllManga to the end of `animeProviderPriority`. Do not
  claim playback until a probed stream decodes a title frame.

## Live capability audit (2026-11-27)

**Status: catalog healthy; stream playback CAPTCHA-blocked.** This audit fixed
the crypto rotation but did not restore stream resolution from this network.

- Crypto evidence: the pinned profile moved from build 189 to live build 193.
  Bootstrap returned HTTP 200 with `epoch: 5`, `partB`, and `k: "k7"`; the
  freshness canary now reports `diagnosis: "current"`, `pinnedBuildId: "193"`,
  `pinnedEpoch: 5`, and `epochsBehind: 0`.
- Rotation shape: build 193 uses boot payload order
  `lane:buildId:host:group:epoch`, boot prefix `ueQcEF8Ty:`, and a
  315360000000 ms epoch scale with 86400000 ms grace. Those constants rotate
  as one unit and are pinned in `packages/providers/src/allmanga/crypto.ts`.
- Search/catalog: provider search and episode catalogs still loaded. Dandadan
  exposed 12 episodes; the broad One Piece search selected `ONE PIECE
  HEROINES`, so broad-search ordering is not a suitable playback benchmark.
- Stream result: all four sub/dub cases stopped at `AllMangaCaptchaError`:
  `AllAnime requires a captcha for stream sources from this network`. No
  stream URL, probe, or decode success is claimed.
- Disposition: keep AllManga registered. The repair proved the authorization
  profile was current; CAPTCHA egress was the blocker, not stale crypto.
  The 2026-11-28 check is the one that moves it last in the default order.

## Summary

- **Runtime class:** Direct HTTP GraphQL + decoded source APIs. No browser should be needed on the hot path.
- **Reference implementation:** Local ani-cli checkout at `~/Projects/osc/ani-cli` — historical only: ani-cli v5 (2026-08-01) moved to anidb.app and deleted its AllAnime code, so the live mkissa JS chunk is the sole source of truth now.
- **Production module:** `packages/providers/src/allmanga/*`.
- **Current status (2026-11-28):** Build 193 is still the live profile. The
  freshness check returns HTTP 200, `diagnosis: "current"`, epoch 5, and zero
  epochs behind, so
  [canary issue #724](https://github.com/KitsuneKode/kunai/issues/724) is no
  longer a stale-constant failure. The Solo Leveling catalog still loads in
  sub and dub. Stream source resolution is CAPTCHA-blocked from this network,
  so AllManga stays registered and last in the default anime order
  (provider-defaults revision 12) and must not claim playback until a probed
  stream exists.

## Current Evidence

### Search and catalog

- `searchAllManga()` uses the `shows` GraphQL query against `https://api.mkissa.net/api`.
- `loadShowCatalogInfo()` uses a show GraphQL query and caches `availableEpisodesDetail`, `episodeCount`, AniList/MAL IDs, and thumbnail data for 45 seconds.
- Browser harvest on 2026-05-25 confirmed AllAnime GraphQL works with the `https://youtu-chan.com` referer.
- The benchmark for `solo leveling` must pin Season 1. Broad search currently returns Season 2 at index `0`; Season 1 is index `1` with AniList `151807` and AllManga id `B6AMhLy6EQHDgYgBF`.

### Stream source flow

Current Kunai flow, derived from the live mkissa chunk (ani-cli v5 no longer implements AllAnime):

```text
episode GraphQL persisted GET + aaReq + x-build-id
  -> "tobeparsed" AES-256-GCM payload (rotating key, pinned build 193, 3650-day epochs)
  -> decoded source names + encoded API paths (or direct https embeds)
  -> per-source API fetch on allanime.day
  -> mp4 / HLS candidates, or deferred Ak DASH descriptor with separate video/audio
  -> verifyCandidateStream resolve gate before a successful result
```

Historical ani-cli source families (before v5), compared with the current Kunai adapters:

| Source family       | Historical ani-cli behavior               | Kunai behavior today                                                                      |
| ------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `Default`           | WIXMP/repackager or master HLS extraction | Supported                                                                                 |
| `Yt-mp4`            | direct tools/fast4speed URL               | Supported                                                                                 |
| `S-mp4`             | API JSON with direct mp4 when present     | Supported when link exists                                                                |
| `Mp4`               | mp4upload page scrape                     | Supported (embed scrape + `Referer: https://www.mp4upload.com`, scoped `--tls-verify=no`) |
| `Fm-mp4` / Filemoon | AES/decrypt path                          | Removed upstream (b8032b7); no Kunai code path remains                                    |
| `Ak`                | Not in the older ani-cli provider list    | Supported via deferred DASH descriptor with separate video/audio                          |

### Historical Solo Leveling S01E01 drift (May 2026)

Live probe on 2026-05-25:

- Correct title: `B6AMhLy6EQHDgYgBF`, episode string `1`, mode `sub`.
- Decoded sources: `Ak`, `S-mp4`.
- `S-mp4` returned a JSON object with `mp4: true` and no usable `link`.
- `Ak` returned `links[0].dash === true`, subtitles, and `rawUrls` with:
  - `vids[]`: multiple video-only `video/mp4` segment-base URLs.
  - `audios[]`: multiple audio-only `audio/mp4` segment-base URLs.
  - `duration`: media duration.
  - `subtitles[]`: English ASS subtitle endpoint.

At the time of that probe, Kunai skipped `Ak` and returned no streams. That source-shape gap is now implemented by `packages/providers/src/allmanga/api-client.ts`; it is not evidence of a current missing adapter. Current live qualification is recorded in the summary above.

### `Ak` DASH proof, 2026-05-26

Command:

```sh
cd .reference/experiments
bun scratchpads/provider-allmanga/allmanga-ak-dash-proof.ts
```

Report:

```text
.reference/experiments/scratchpads/provider-allmanga/allmanga-ak-dash-proof-report.json
```

Result:

| Field                  | Value                                 |
| ---------------------- | ------------------------------------- |
| `providerOk`           | `true`                                |
| `akFound`              | `true`                                |
| `videoRepresentations` | `16`                                  |
| `audioRepresentations` | `3`                                   |
| `subtitleCount`        | `1`                                   |
| `mpvStarted`           | `true`                                |
| `mpvMs`                | ~1.3-1.6 s across repeated local runs |
| `failure`              | `null`                                |

The experiment generated a temporary MPD from one selected video representation and one selected audio representation, then let mpv play through the intended 5-second proof window. The durable report is redacted and contains no raw media URLs or signed query params. The current script cleans the temp directory for its own run; older temp MPDs from earlier unsafe proof runs may still exist under `/tmp/kunai-allmanga-ak-*` and should be removed manually or with explicit approval.

## Known

- Search/catalog uses GraphQL with the provider referer; historical successful probes above are dated evidence.
- The November 27 bootstrap success was for build 193, epoch 5. The current
  build is pinned in `packages/providers/src/allmanga/crypto.ts`. Bootstrap
  success and playable-stream verification are separate checkpoints: the same
  audit that proved build 193 current still hit CAPTCHA before stream sources.
- Source APIs can return valid data that is not a single HLS/mp4 URL.
- Returning only the `Ak` video URL would be wrong because audio is separate.
- `rawUrls` is adapted into an opaque deferred DASH descriptor containing both selected video and audio representations; subtitles remain attached. Deterministic coverage is in `packages/providers/test/allmanga.test.ts`. This implementation does not establish current live playback.

## Recovering a build rotation

This section records rotations when the provider exposed a public bootstrap.
Treat authentication, CAPTCHA, and WAF refusals as stopping points. Build 193
was recovered on 2026-11-27: bootstrap accepted the complete profile, while
stream resolution remained blocked by CAPTCHA, so bootstrap freshness is the
validated boundary.

Upstream rotates the client crypto roughly monthly
(`81` → `119` → `140` → `166` → `171` → `177` → `181` → `189` → `193`). The
_derivation_ constants move together — build id, salts, fragment offsets, mask
fragments, key, epoch length/grace — and a partial update fails exactly like a
total one, so recover those as a set. The persisted-query hash rotates on its own schedule and can be
stale while the derivation set is current, or the reverse; either way every
resolve returns zero streams, so check both. Done 2026-09-08 for `140` → `166`,
2026-10-13 for `171` → `177` (two intermediate builds `172`–`176` never made it
into the tree — probing `166`–`174` returned `unknown_build_id` while `177`
answered `invalid_boot_token`, bracketing the live generation before the chunk
was read), and 2026-10-19 for `177` → `181`.

**Read the failure first — the endpoint says which half is stale.**

| Bootstrap answer                  | Meaning                                               |
| --------------------------------- | ----------------------------------------------------- |
| `404 unknown_build_id`            | `ALLMANGA_BUILD_ID` rotated out                       |
| `403 invalid_boot_token`          | build id is current, the derivation constants rotated |
| `400 missing_build_id` / `..lane` | a dropped query param, not upstream drift             |
| Cloudflare HTML instead of JSON   | access denied or challenged                           |

**Then re-extract from the crypto chunk.** It is the chunk under
`cdn.mkissa.net/all/mk/_app/immutable/chunks/` containing both `buildId` and
`client-crypto` (`BVxTyUEI.js` on 2026-09-08, `RD7DzHLl.js` on 2026-10-13,
`Cs-j4hUW.js` on 2026-10-19, `CkL4bHwD.js` on 2026-11-27); reach it by
crawling `_app/immutable/entry/app.*.js`.
Strings are 3-character fragments in a rotated table, so nothing greps out as a
literal — and **every symbol name in this section rotates with the build**, so
find them by shape, not by name. On build 177 the pieces were: `tu()` returns
the string array; `Un(e) = tu()[e - 374]` is the accessor; `At`/`cr` are
two-arg wrappers over `Un`; and a `push/shift` checksum IIFE `})(tu, N)`
rotates the array in place — replay it verbatim in a JS engine before reading.
The config object literal (`$f`, next to the `tu` table) then reads almost
plainly:

- `saltMul`, `saltAdd`, `fragMul`, `fragAdd` — literal numbers.
- `bootPrefix`, `parts` — concatenated `At()`/`cr()` calls plus suffixes;
  `join` is a literal.
- `md = cr(…)` — the build id (`"177"` on 2026-10-13).
- `vm = [At(…)+…, …]` — the four base64 8-byte mask fragments.
- New on 177: `v`, `omitEmptyLane`, `envXor`. `envXor` is XORed into every
  mask-key byte only when the `Xk()` browser-env probe passes; API requests
  accept the raw mask, so it is documented in `crypto.ts` but not ported.

On build 181 the crypto moved to a **multi-domain** layout — the same chunk now
carries several independent string tables, each with its own accessor and
`push/shift` IIFE: `nu`/`ga` (offset 282) feeds the crypto cluster through
shifted two-arg wrappers (`or`, `Tt`); `au`/`pr` (offset 425) feeds the
`x-aa-boot` request builder; `ru`/`ma`/`jt` (offset 423) feeds the env probe
`Qk`; `wu`/`dn` (offset 144) names the GraphQL request fields (`aaReq` at
`dn(182)`). The config object `Df` still reads plainly once its wrappers are
evaluated; the build id is `fd = Tt(642,518)` → `"181"`, reached indirectly via
`Or = py() → fd`. A 7.7KB `const io=(function(){…})()` self-check + `eT()` call
sits between the `nu` IIFE and the `nu` table — in a replay sandbox it must run
(or be neutered) before the values read correctly, and it patches `console`, so
snapshot `console.log` before evaluating the region. New on 181: `envXor`
re-rolled to `82`; the `Qk()` env probe still gates whether it applies — the
bootstrap accepts the **raw** mask only, same as 177. The signed payload field
order moved to `buildId:group:host:epoch:lane` joined by `:`.

Historic name map for orientation: 140/166 called the table `Xc`, the accessor
`Vr`, the config `Rf`, the masks `mm`, and the build id `cd = fr(296)`. `parts`
is the boot payload field order and rotates independently of the separator;
build 140 signed `group.host.lane.buildId.epoch`, build 166 signed
`group:lane:epoch:host:buildId`, build 177 signs `group/lane/host/buildId/epoch`,
build 181 signs `buildId:group:host:epoch:lane` joined by `:`; build 193
signs `lane:buildId:host:group:epoch` joined by `:` and uses a 315360000000 ms
epoch scale with 86400000 ms grace.

**The persisted query hash rotates too**, and separately. It is a true persisted
query — the document is never sent — so a stale hash returns
`PersistedQueryNotFound` and every resolve yields zero streams. Rebuild it by
expanding the episode query template — find the builder whose body contains
`episode(` (named `iK` on 140, `Dj` on 177 and 181) and expand its fragments
(`Oi`, `Kt`, `Zr()`, and their children `Hd`, `Hs`, `ku`→`Ka`→`fR`/`dp`→`mR`/`up`;
on 181 the children are `St`, `Gt`, `GS`, `Qz`, `en`, `Eu` — conditionals take
`[true,false]` argument sets), then take `sha256` of the result with the
mobile-only `$qat` lines omitted — the pinned hash is the desktop variant.
Build 181 kept the episode template byte-identical to 177, so the hash did not
rotate; verify by resolving rather than assuming.

Confirm the chain as far upstream allows before landing: bootstrap must answer
`200` with a `partB`; when CAPTCHA does not intervene, the episode GET must
return `"tobeparsed"` rather than an `AA_CRYPTO_*` or
`PersistedQueryNotFound` error, and the resolved URL must decode —
`mpv --no-config --vo=null --ao=null --frames=2`. On 2026-09-08 that full
chain produced h264 1920x1080 with `alang=jpn` audio from
`video.wixstatic.com`. On 2026-11-27 build 193 bootstrap answered 200, but
CAPTCHA stopped every audited stream resolve before the episode/decrypt and
decode checkpoints, so those checkpoints remain unproven for this rotation.

`NEED_CAPTCHA` after a few rapid resolves is upstream rate limiting, not a
crypto fault; it surfaces as `AllMangaCaptchaError` and must not be worked
around.

## Unknown

- Whether mpv can play generated `Ak` MPDs reliably across titles beyond the Solo Leveling proof.
- Whether AllManga emits `Ak` broadly or only for specific catalog/CDN cases.
- Whether the local ani-cli branch has since gained `Ak` support upstream. Re-check before production implementation.

## Recommended Fix Shape

### ~~P0: Promote the proven `Ak` DASH shape behind tests~~ — landed

`Ak` shipped: `allmanga/direct.ts` runs an ak-only fallback lane (with its own
abort cap so a hung Ak can't stall the next provider) and the manifest's source
inventory lists `Ak` alongside Default/Yt-mp4/S-mp4/Mp4/Luf-Mp4. The items below
remain as standing guidance, not open work.

### P1: Expand the proof matrix

Before broad confidence:

1. Run the same MPD proof against at least two more AllManga titles.
2. Include one dub case if `Ak` emits dub audio.
3. Confirm token expiry and cache TTL expectations for generated MPDs.

### P2: Keep request economy bounded

- Keep persisted GET first and POST fallback second.
- Keep show catalog/source caches.
- Bound parallel per-source API jobs if source count grows.
- Memoize source-family failures per episode during one resolve so empty `S-mp4` does not get retried uselessly.

## Regression Samples

| Case                       | Identity                                                    | Expected                                                            |
| -------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------- |
| Solo Leveling S1E1 sub     | AllManga `B6AMhLy6EQHDgYgBF`, AniList `151807`, episode `1` | `Ak` DASH shape, should eventually play with audio                  |
| Solo Leveling broad search | Query `solo leveling`                                       | Season 2 index `0`, Season 1 index `1`; benchmark must pin identity |
| Existing fixture           | `packages/providers/test/fixtures/allmanga/*`               | Existing Default/S-mp4 behavior remains stable                      |

## Rejected Shortcuts

- Do not return video-only `Ak` URLs.
- Do not add Playwright to AllManga production resolve.
- Do not treat broad search index `0` as the expected title for latency comparisons.
