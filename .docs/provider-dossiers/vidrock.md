---
status: current
lastReviewed: "2026-12-29"
---

# Provider: VidRock

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Live sweep & decoy-segment fix (2026-12-29)

**Status: qualified — 12/12 on two sweeps (usually 3.2 s), 4/4 on non-sweep titles (2.7 s), `providers:check` 4.2 s.**

- Root cause of 1-frame EOF on Fight Club, Spirited Away, and The Lives of Others: `Nova` (`planetaryodyssey.xyz`) wraps MPEG-TS inside a complete 1×1 APNG (`IHDR` + `acTL` + `fcTL` + `IDAT` + custom `tsDa` chunk holding TS at offset 122) or WebP header. The shared resolve gate (`packages/providers/src/shared/stream-reachability.ts`) previously allowed image-magic segments whenever TS sync appeared anywhere in the first 4 KiB, so `Nova` passed the gate and then `mpv` probed byte 0 as `apng (1x1)`, decoded 1 frame, and exited 0 before EOF.
- Fix: the shared gate now requires TS or fMP4 at offset 0 whenever byte 0 carries image-container magic, rejecting APNG/PNG/WebP-wrapped TS definitively while still accepting genuine TS/fMP4 segments merely mislabelled `image/*`. `vidrock/direct.ts` also raises `resolveGateMaxProbes` to `5` so multi-rung decoy lanes cannot exhaust the gate before clean siblings (`Astra` on `vedge.cursed.st`, `Lyra` on `img1.hscow.com`) are probed.
- Measured after fix (isolated profile, real `mpv` decode + duration floor):
  - Sweep #1 (12 titles): **12/12**, usually **3.2 s**.
  - Sweep #2 (12 titles): **12/12**, usually **3.2 s**.
  - Extra 4 titles (The Matrix, In the Mood for Love, Chernobyl S1E1, Better Call Saul S3E5): **4/4**, usually **2.7 s**.
  - `providers:check vidrock` (Fight Club, 30 frames): **plays** (**4.2 s**).

## Live five-title check (2026-12-22)

**Status: working on 3/5 titles; `cdn2.ngcloud.app` plays cleanly at 1080p, older titles fall back to `Nova` decoy segments.**

- `bun run providers:check vidrock`: **plays** (9.0 s).
- Five-title matrix (isolated profile, mpv 30-frame decode + 60 s frame inspection):
  - Dune: Part Two (2024): **played**, 9949 s, 1920×804 clean frame (`cdn2.ngcloud.app`, `resolveMs=5902`).
  - Casablanca (1942): failed — only `Nova` populated; resolve gate rejected `planetaryodyssey.xyz` as `image-container decoy, not media` (`image/webp`, `RIFF@...WEBPVP8X`).
  - Severance S02E01 (2025): **played**, 2934 s, 1920×804 clean frame (`cdn2.ngcloud.app`, `resolveMs=14536`).
  - Seinfeld S01E01 (1989): resolved raw master playlist from `Nova` (`planetaryodyssey.xyz`), then failed in `mpv` (`(png 5000 kbps)` / `(webp 3000 kbps)` invalid data). Follow-up probe confirmed both variants serve `image/png` and `image/webp` decoy headers that the resolve gate rejects when probed.
  - Parasite (2019, ko): **played**, 7909 s, 1920×800 clean frame (`cdn2.ngcloud.app`, `resolveMs=4599`).
- Note: `cdn2.ngcloud.app` is shared with Rivestream on Dune: Part Two, Severance S02E01, and Parasite.

## Live capability audit (2026-11-27)

**Status: broken for playback despite API resolution.** Do not read a
`resolved` result here as a working stream: the resolve gate did not positively
verify these cases, and independent probes refused them.

- Fixture coverage: Inception, Fight Club, Breaking Bad S01E01, Dutton Ranch
  S01E01.
- Result: 4/4 API resolves returned streams, but 0/4 independently probed
  selected streams were reachable; probes answered HTTP 502. mpv exited without
  writing a decode frame.
- Inventory: 4-7 named servers per case (`Astra`, `Atlas`, `Elara`, `Lyra`,
  plus case-specific rows), with advertised audio labels `en`, `hi`, and `ta`;
  no quality rank, dynamic-range, or subtitle inventory was exposed.
- Resolve latency was 3.43-4.54 s.
- Actual attempted media dependencies: `cdn.ngcloud.app`,
  `cdn2.ngcloud.app`, `img1.hscow.com`, and `img1.fcxmb.com`.
- Disposition: keep registered but demoted behind VidLink, Movy, and
  Rivestream. No deterministic adapter fix was established; the measured
  failure is upstream media delivery.

## Production status (2026-11-24)

The November 23 hosted sweep reached the site and received HTTP 403 from
its configured `vidrock.net` API. On November 24 the same API returned
HTTP 200 JSON locally for the sweep's Fight Club fixture. The production
adapter resolved six probe-accepted streams for that movie and seven for
Breaking Bad S01E01. This qualifies local resolution. Hosted egress and
decoded playback are still unverified.

VidRock [announced a move from `vidrock.ru`](https://vidrock.ru/) to
[`vidrock.to`](https://vidrock.to/). The public move notice names the old
`.ru` host, and the configured `.net` API still works from this network.
There is no confirmed request or response change to apply to Kunai's adapter.

## Summary

- **Media kinds:** Movies, TV Series (TMDB-keyed).
- **Search support:** No (resolve-only — TMDB id goes straight into the API path).
- **Episode catalog support:** No.
- **Stream resolve support:** Yes. `GET https://vidrock.net/api/movie/{tmdbId}` /
  `GET https://vidrock.net/api/tv/{tmdbId}/{season}/{episode}` answers a JSON
  map of server lanes; each lane's `url` is a base64url blob of
  `iv(12) ‖ AES-256-GCM(ciphertext)` decrypting to a direct stream URL.
- **Crypto:** AES-256-GCM, 256-bit key recovered from the site's player bundle
  (`vidrock.net/assets/index-*.js`, hex constant `7f3e9c…`). Key is shared
  site-wide; the per-lane IV rides inside the ciphertext blob.
- **Language/audio/subtitle model:** Lane entries carry `language`/`flag`
  (e.g. `"English"`/`"us"`), mapped to `audioLanguages`. Subtitles live on a
  sibling service (`sub.vdrk.site`, v1/v2 endpoints) — not wired into resolve.
- **Server/source model:** ~5 named lanes per title — Nova/Atlas
  (`cdn*.ngcorp.dad`), Luna (`*.workers.dev`), Orion (rotating `.lol`/`.site`
  hosts), Astra (usually null). Lane names remain stream flavor labels within the shared direct source.
- **Quality model:** `/playlist/` lanes return JSON entries with `url` and
  `resolution`; these become quality rows through `qualityHint`. Other lanes are inspected through the bounded, guarded HLS reader, including
  extensionless endpoints. Parsed masters expose real variant URLs; media playlists
  remain one Auto row. A master requiring separate audio remains whole.
- **Known failure modes:** AES key rotation on deploy (decrypt throws → lane
  skipped); gated lanes that only serve real browsers — see below.

## User-Facing Capabilities

| Capability            | Supported | Evidence                                   | Notes                                                                          |
| --------------------- | --------: | ------------------------------------------ | ------------------------------------------------------------------------------ |
| Search                |        no | n/a                                        | Resolve-only; TMDB id is the lookup key.                                       |
| Episode list          |        no | n/a                                        |                                                                                |
| Server switch         |       yes | per-lane stream rows                       | Nova, Atlas, Luna, Orion, Astra.                                               |
| Quality switch        |   partial | JSON playlist `resolution` → `qualityHint` | JSON playlist rows and safely separable HLS variants.                          |
| Audio language switch |       yes | `language`/`flag` lane fields              | `audioLanguages` per row.                                                      |
| Direct mpv playback   |       yes | verified `movie/550` + `tv/1396/1/1`       | Current browser UA, VidRock Referer and Origin; requalify playback separately. |

## Stream headers and manifest evidence

The current adapter sends a browser UA, `Referer: https://vidrock.net/` and
`Origin: https://vidrock.net` on discovery, HLS expansion and the candidate gate.
The old space-UA/no-Referer recommendation is superseded by this request contract.
Opaque worker URLs are not intrinsically HLS: only observed `#EXTM3U` document
bytes establish HLS inventory, never a host suffix or MIME alone. Bounded failures
retain the original unknown candidate for the unchanged resolve gate to judge.
Manifest subtitles and audio languages are retained when present; no external
subtitle service was added.

An isolated, bounded October 24 TMDB 550 movie resolve produced two adaptive Auto
rows plus 1080/800/720/534/360/266 HLS rows, with no sidecar subtitles. Discovery
reported nine populated lane names. The probe succeeded with the current headers;
this is resolve evidence on one Linux host, not a decoded-frame playback test.

## Failure modes

- **`Invalid encrypted URL` (400/403):** lane token invalid or bound to a
  browser session — expected on gated lanes.
- **Key rotation:** `decryptVidrockStreamUrl` throws; the lane is skipped, not
  fatal. If every lane throws, the scheme rotated — recover the new hex
  constant from the site's `index-*.js` (search `AES-GCM`/`importKey`).
- **Empty lane map:** some titles return all-null lanes (brand-new releases).

## History

- Pre-2026-09 adapter used AES-CBC-encrypted item ids in the API path — the
  live API rejects those ids (`Invalid ID`). Replaced by the plain-id +
  per-lane AES-GCM scheme on 2026-09-21.
