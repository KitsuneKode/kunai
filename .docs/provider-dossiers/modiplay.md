---
status: current
lastReviewed: "2026-12-30"
---

# Modiplay dossier

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/providers.mdx`.

## Local playback check (2026-12-29)

The 12-title series sweep decoded 5/12 (typical wait 8.2 s). All seven
misses returned HTTP 200 embed pages without a VSEmbed slot. Oppenheimer,
Parasite, Casablanca and The Office S5E14 listed only HDPlay4u. Spirited
Away also listed Vidara. The Lives of Others and Severance S2E1 also
listed StreamHG. Even perfect coverage of the latter two alternatives
would reach only 8/12. The [film intake](./2026-12-26-film-source-intake.md)
records HDPlay4u’s sealed player URLs. No attempt was made to unpack them.

## Direct slots (2026-12-30)

The adapter now reads up to four VSEmbed, FileSunny and TodayFiles slots and checks the playlist and media before selection.
The first two local sweeps with these slots still played 5 of 12. Several missing titles listed only unsupported players.
The media probe rejects complete previews under 30 seconds without another request for the playlist.

## Identity and lane

- Config/provider id: `modiplay`
- Lane: movies and series
- Origin: `https://rozgarlelo.modiplay.xyz` (via `vsembed.com` slot)
- Production adapter: `packages/providers/src/modiplay/direct.ts`
- Fixture suite: `packages/providers/test/modiplay-direct.test.ts`

## Contract

Modiplay is TMDB-addressed with no login, challenge, or crypto:

1. `GET https://rozgarlelo.modiplay.xyz/embed/tmdb/movie?id={tmdb}` (or `/embed/tmdb/tv?id={tmdb}&s={s}&e={e}`) lists embed slots, including `/proxy.php?p=vsembed&c={code}&...`.
2. `GET https://rozgarlelo.modiplay.xyz/proxy.php?p=vsembed&c={code}&noredirect=1` returns HTML containing a direct `master.txt` HLS URL and `SEG_REF` (`https://vsembed.com/{code}`).
3. The HLS master playlist advertises 1080p, 720p, and 480p/540p variants with dual audio (`hi` and `en`) and serves fMP4 (`iso6`) segments named `.woff2`.

Note: `ffmpeg` requires `-allowed_extensions ALL -extension_picky 0` to probe the `.woff2` segment names directly; Kunai's local playback path handles them cleanly (confirmed via `bun run providers:check modiplay`).

## Independence assessment

Measured final media hosts across five titles:

- `s36.trendwavemetro.cyou` (Fight Club)
- `s2.summitfieldmedia.space` (Inception)
- `s1.foresthaveneco.shop` (The Matrix)
- `s1.summitfieldmedia.space` (Breaking Bad S01E01)
- `s70.clearcrestinnovation.site` (Game of Thrones S01E01)

None overlap VidLink, VidRock, Rivestream, Movy, or Cineruv.

## Live evidence — 2026-12-22

- `bun run providers:check modiplay`: **plays**, `13.8 s` total wait to first frame.
- Visually inspected Fight Club frame at 60s (`2592x1080`, 2.40:1 anamorphic opening neural-zoom credits shot, 1,598,416 B).
- 5-title `mpv` playback check (`--start=60 --frames=1`):

| Title                  | Played | Duration | Resolution | Host                            | Subtitles | Audio   |
| ---------------------- | ------ | -------- | ---------- | ------------------------------- | --------- | ------- |
| Fight Club             | yes    | 8348 s   | 1920x1080  | `s36.trendwavemetro.cyou`       | 0         | `hi,en` |
| Inception              | yes    | 8888 s   | 1920x1080  | `s2.summitfieldmedia.space`     | 0         | `hi,en` |
| The Matrix             | yes    | 8179 s   | 1920x1080  | `s1.foresthaveneco.shop`        | 0         | `hi,en` |
| Breaking Bad S01E01    | yes    | 3487 s   | 1920x1080  | `s1.summitfieldmedia.space`     | 0         | `en,hi` |
| Game of Thrones S01E01 | yes    | 3697 s   | 1920x1080  | `s70.clearcrestinnovation.site` | 0         | `hi,en` |

No subtitle tracks are exposed by the `vsembed` slot. `localOnly: true` / `relaySafe: false`.
