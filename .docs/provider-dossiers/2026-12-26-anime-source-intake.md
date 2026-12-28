---
status: current
lastReviewed: "2026-12-26"
---

# Anime source intake, 2026-12-26

> Agent-facing (L3). Never linked from published docs.

Goal: expand the anime lane in `packages/providers/src/source-roster.ts` from 8 playing sources to 10,
adding backends none of the existing 8 use (`hianime` / ZokoAnime, `animegg` / VidCache,
`kickassanime` / Krussdomi, `anilight` / Satella, `kaizoku` / `api.kaizoku.site`, `anizone` /
Seiryuu, `piratexplay` / Ravok, `anidap` / MegaVid + Nexabloom + Krussdomi + Zoko). Non-playing
entries already in the roster: `miruro` (scrambles answers) and `allanime` (CAPTCHA).

Candidates came from all **39** `lane: "anime"` rows in `/var/tmp/kunai-keep/sources/first.json`,
a secure-DNS (`cloudflare-dns.com/dns-query` + `curl --resolve`) re-check of previously unreachable
sites, the 15 starred anime entries on `fmhy.net`, and bonus checks from `theindex.moe`.

Already ruled out before this pass (see `.docs/provider-dossiers/2026-12-25-anime-source-intake.md`
on `feat/anime-sources-ten`): `anipm.pk` (`ani.pm`, terms and Turnstile), `animedex.fun` (terms say
"Don't scrape us"), plus 14 other sites (`aniyan.to`, `animesuge.cz`, `reanime.cz`, `gotaku.to`,
`animex.one`, `nekowatch.xyz`, `anixo.live`, `anistream.one`, `weebtube.cc`, `jjba.lol`,
`animepahe.pw`, `anime.nexus`, `anv.to`, `animotvslash.org`, `anime.uniquestream.net`).

## Result

**1 new source added: `koianime` (`packages/providers/src/koianime/`, commit `9ea0fdc8b`).**

- `bun run --cwd apps/cli providers:sweep koianime`: **12/12 played, median 8.4 s** (1920x1080,
  dual audio `jpn` + `eng`, styled `.ass`/`.srt` subtitles on `lostdreamland.cc`).
- Visual frame check on Frieren ep 1 (`00000001.png`, 2.37 MB): crisp 1920x1080 anime video, no
  watermark or placeholder.
- Upstream backend reported by `hd1`: **FlixCloud** (`fetch9.flixcloud.cc`), not used by any of the
  previous 8 playing anime sources.
- **Transparency note:** `hd1`'s JSON metadata (`raw.api`) reports that KOIanime itself resolves
  `animex.one` + `flixcloud.cc`. Direct fetches of `fetch9.flixcloud.cc` return an encrypted
  playlist body, while `koianime.lol` serves plain JSON, plain standard HLS `#EXTM3U`, and direct
  plain `lostdreamland.cc` subtitles. Kunai talks only to `koianime.lol` and `lostdreamland.cc`.
- **Lane total: 9 of 10 playing independent anime sources.** Under the hard rules, no second
  independent, working, compliant backend was found in this candidate set.

## Priority candidates from `first.json` (20)

| Candidate          | Sub / Dub | Backend / ecosystem                                                  | Result   | Reason                                                                                                                                                                                                                                                                                                                        |
| ------------------ | --------- | -------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `2dhive.com`       | Sub + Dub | `babastream.top` (`/api/cap-verify`, `/api/resolve`)                 | Left out | Embed uses `/api/cap-verify` (CAPTCHA verification) and client-side crypto.                                                                                                                                                                                                                                                   |
| `anihq.cc`         | Sub + Dub | WordPress `kiranime_pro` -> `voe.sx`, `mixdrop.ag`                   | Left out | Embeds obfuscated 3rd-party file hosts (`voe.sx`, `mixdrop.ag`), no clean direct stream API.                                                                                                                                                                                                                                  |
| `anichan.to`       | Sub + Dub | Own API (`/api/watch/session`, `/api/watch/human`, `/servers`)       | Left out | Watch flow explicitly loads Cloudflare Turnstile (`turnstileSiteKey`) and uses `window.crypto.subtle`.                                                                                                                                                                                                                        |
| `yenime.net`       | Unknown   | Supabase-backed Next.js shell                                        | Left out | No direct streaming API exposed in frontend chunks.                                                                                                                                                                                                                                                                           |
| `shonen.to`        | Sub + Dub | `/sources/shonen` -> `vidcloud.sbs` / `cdn.shonen.to`                | Left out | `/sources/shonen` returned HTTP 502 Bad Gateway on repeated checks (154587, 205909, and DoH re-check).                                                                                                                                                                                                                        |
| `tatakai.me`       | Sub + Dub | `server.tatakai.app` / `api.tatakai.me` (`/api/v3/...`)              | Left out | `api.tatakai.me` returned JSON 404 on root, `server.tatakai.qzz.io` returned SPA HTML, bundle carries `crypto` and `turnstile` references; no open unencrypted stream route verified.                                                                                                                                         |
| `banime.top`       | Sub + Dub | Only `consumet` live -> `fetch1.nexabloom.top` / `crystaldrift`      | Left out | Terms only forbid abusive API disruption and robots allows `/`, **but** only `consumet` returned streams and it hits the same MegaPlay/Nexabloom CDN already used by `anidap`'s `yuki`. Other slots (`4animo`, `vidmoly`, `anivexa`, `anikoto`, `moviebox`, `anistar`, `anidb`, `miruro`) returned empty/400/404/502/timeout. |
| `anisnatch.cz`     | Sub + Dub | `kuroiru.co` aggregator (`animepahe`, `mkissa`, `animegg`, etc.)     | Left out | Aggregator over already-included or already-ruled-out backends; no independent direct stream API.                                                                                                                                                                                                                             |
| `lunarx.cz`        | Unknown   | Next.js + `api.lunarx.cz` + `/api/proxy/m/`                          | Left out | Client chunk has `crypto=true`; `api.lunarx.cz/robots.txt` returned 404 and no unencrypted stream endpoint was exposed.                                                                                                                                                                                                       |
| `watchanimez.me`   | Sub + Dub | Vite SPA (`WatchAnimeX`) + AniCore OAuth                             | Left out | Watch chunks (`useWatchPageState`, `EclipseDesktopWatch`) expose no direct unencrypted stream API.                                                                                                                                                                                                                            |
| `www.enma.lol`     | Sub + Dub | `api.enma.lol` -> `megaplay.buzz`, `tryembed.site`, `novuscloud`     | Left out | `api.enma.lol` returns encrypted opaque base64 even with matching `Origin` and `Referer` headers; `novuscloud.buzz` returned 530.                                                                                                                                                                                             |
| `www.aniraku.tech` | Sub + Dub | `api.aniraku.tech` (`flixcloud`, `anv`, `megavid`, `zoko`, `animex`) | Left out | Clean AGPL-3.0 terms and `robots.txt` (`Allow: /`), **but** its `flixcloud` proxy (`Yokan`) returned `exit=4` in `mpv` and HTTP 404 on proxied subtitles; its other lanes (`anv`, `megavid`, `zoko`, `animex`) overlap `anidap` and `hianime`. `koianime` serves FlixCloud cleanly instead.                                   |
| `meguanime.com`    | Sub + Dub | `megaplay.buzz`, `vidhawk.buzz`, `ani.pm`                            | Left out | Duplicate/encrypted/ruled-out embeds (`megaplay` AES-CBC, `vidhawk` crypto proxy, `ani.pm` ruled out).                                                                                                                                                                                                                        |
| `hinatatv.site`    | Sub + Dub | `flixcloud.cc`, `megaplay.buzz`, `animepapa.cyou`, `vumeto.xyz`      | Left out | `animepapa.cyou` (`segment.animepapa.cyou/resolve/...`) returned HTTP 502 on both sub and dub; `vumeto` rejected 2026-12-24; `megaplay` encrypted; `flixcloud` covered by `koianime`.                                                                                                                                         |
| `sakusaku.to`      | Sub + Dub | `vidup.to`, `kodikplayer.com`                                        | Left out | Embeds `vidup.to` (rejected 2026-12-24) and `kodikplayer.com`.                                                                                                                                                                                                                                                                |
| `zen-bu.cc`        | Sub + Dub | Next.js SPA (26 chunks scanned)                                      | Left out | Terms only forbid degrading scraping rates, **but** no direct stream API is exposed in client chunks (only tracker OAuth/embeds).                                                                                                                                                                                             |
| `kyren.moe`        | Sub + Dub | `api.kyren.moe`                                                      | Left out | Loads Cloudflare Turnstile (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `/v0/api.js?render=explicit`) and documented `/api/anime/search` / `/api/stream/` returned 404.                                                                                                                                                                 |
| `kawaiianime.cc`   | Arabic    | Next.js Arabic anime site                                            | Left out | Arabic-targeted (`مشاهدة الأنمي المترجم بالعربية`); no direct English sub/dub stream API found.                                                                                                                                                                                                                                |
| `animetvplus.xyz`  | Sub + Dub | `edge.animetvplus.xyz` / `embed.animetvplus.site` (`/dx/`)           | Left out | `player/dx.js` unscrambles XOR-scrambled TikTok CDN segments in the browser.                                                                                                                                                                                                                                                  |
| `animeheaven.me`   | Unknown   | Unreachable                                                          | Left out | Timed out twice on direct fetch and returned HTTP 0 on DoH `curl --resolve` (192.99.9.229); `koianime` `hd4` also reports AnimeHeaven uses a protected gate player.                                                                                                                                                           |

## Other `first.json` anime rows (14)

| Candidate              | Sub / Dub | Backend / ecosystem                                                 | Result    | Reason                                                                                                                                                       |
| ---------------------- | --------- | ------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `koianime.lol`         | Sub + Dub | **`hd1` -> FlixCloud (`fetch9.flixcloud.cc`) + `lostdreamland.cc`** | **Added** | **12/12 played, median 8.4 s** in `providers:sweep koianime`; 1080p dual audio (`jpn`+`eng`), `.ass`/`.srt` subs, no CAPTCHA/Turnstile/login/anti-bot terms. |
| `anipm.pk`             | Sub + Dub | `ani.pm`                                                            | Left out  | Ruled out before intake (terms + Turnstile).                                                                                                                 |
| `animedex.fun`         | Unknown   | Own site                                                            | Left out  | Terms explicitly state `"Don't scrape us"`.                                                                                                                  |
| `aniclover.cc`         | Sub + Dub | `/api/stream` -> `/api/hls?t=...`                                   | Left out  | `/api/stream` returned 200, **but** `/api/hls?t=...` and subtitle proxy returned HTTP 403 Forbidden even with matching `Origin` and `Referer`.               |
| `anihosts.xyz`         | Sub + Dub | Embeds `embed.animetvplus.site`                                     | Left out  | Same backend as `animetvplus.xyz` (XOR-scrambled TikTok CDN segments).                                                                                       |
| `anikage.cc`           | Sub + Dub | `koto`/`rai`/`kite`/`ken` + `vidcloud.se`                           | Left out  | API returns encrypted base64 tokens (`AccUU6KvTnWE...`), `kage` (`vidcloud.se`) is an SPA shell, and watch page embeds `PUBLIC_TURNSTILE_SITE_KEY`.          |
| `anikura.club`         | Unknown   | Next.js SPA                                                         | Left out  | Terms only forbid harmful-scale scraping, **but** `/watch/...` returned HTTP 403.                                                                            |
| `anime.way2movies.vip` | Unknown   | Unknown                                                             | Left out  | Cloudflare `403 Just a moment...` challenge.                                                                                                                 |
| `crimsonfansubs.com`   | Unknown   | Unknown                                                             | Left out  | reCAPTCHA Enterprise and Turnstile scripts on front page.                                                                                                    |
| `pahenime.com`         | Unknown   | Obfuscated JS (`_0x41217f`)                                         | Left out  | Heavily obfuscated client JS; no clean stream API exposed.                                                                                                   |
| `tsukuyomi.tv`         | Sub + Dub | Embeds `megaplay.buzz`                                              | Left out  | `megaplay.buzz` encrypts `sources` (`enc`, AES-CBC).                                                                                                         |
| `yomi.to`              | Sub + Dub | Next.js SPA                                                         | Left out  | Loads Cloudflare Turnstile script on front page.                                                                                                             |
| `9animstv.to`          | Sub + Dub | WordPress -> `abyssplayer.com` (`iamcdn.net`)                       | Left out  | Embeds obfuscated Hydrax/Abyss player (`abyssplayer.legacy.js`).                                                                                             |
| `luciferdonghua.in`    | Unknown   | WordPress (donghua)                                                 | Left out  | Returned HTTP 500 on both direct fetch and DoH `curl --resolve`.                                                                                             |

## Chinese animation / donghua sites (5 — assessed separately, not counted toward 10)

All five are WordPress (`animestream` / LiteSpeed) sites with HTTP 200 responses, clean `robots.txt`,
and no anti-automation terms found:

| Site                | Sample episode embeds observed                |
| ------------------- | --------------------------------------------- |
| `animexin.dev`      | `geo.dailymotion.com`, `ok.ru`, `play.d.tube` |
| `donghuastream.org` | `geo.dailymotion.com`, `rumble.com`, `ok.ru`  |
| `lmanime.com`       | `geo.dailymotion.com`, `mp4upload.com`        |
| `animekhor.org`     | `geo.dailymotion.com`, `ok.ru`, `rumble.com`  |
| `donghua4k.net`     | `geo.dailymotion.com`                         |

**What one separate donghua source would add:** Chinese animation (3D/2D donghua such as _Renegade
Immortal_, _The Great Ruler_, _Dao of the Bizarre Immortal_) that standard anime catalogs mostly
miss or carry late. It would **not** improve coverage on the 12 Japanese anime sweep titles and
relies on third-party video hosts (Dailymotion, OK.ru, Rumble, mp4upload) rather than a dedicated
anime origin CDN, so it is left out of the anime 10-source count and noted as a possible separate
future source.

## Secure-DNS (DoH) re-check of unreachable sites & extra checks

All previously unreachable, timed-out, or ISP-sinkholed anime hosts were re-checked via
`cloudflare-dns.com/dns-query` + `curl --resolve`:

| Site / mirror                                                                              | DoH IP                   | Status           | Result / reason                                                                                            |
| ------------------------------------------------------------------------------------------ | ------------------------ | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `www.wco.tv`                                                                               | `172.67.68.250`          | 200              | Left out: base64+offset HTML scrambler and iframe is paywalled (`free.wcopremium.tv`, "Get PREMIUM Now!"). |
| `wcostream.tv`                                                                             | `104.26.13.49`           | 403              | Cloudflare challenge.                                                                                      |
| `animepahe.pw` / `.org` / `.si` / `.ru`                                                    | multiple                 | 403/0/200        | `.pw`/`.org` CF-403; `.si` HTTP 0; `.ru` is a parked/fake page (`58363860855`).                            |
| `animekai.to` / `anikai.to`                                                                | `103.224.182.246` / none | 200 / no DNS     | `animekai.to` is a parked for-sale domain (`abovedomains.com`); `anikai.to` has no A record.               |
| `hianime.to`                                                                               | `172.67.128.56`          | 0                | Unreachable even with DoH (official mirrors already covered by `hianime`).                                 |
| `animesuge.cz`                                                                             | `104.21.20.10`           | 0                | Unreachable even with DoH.                                                                                 |
| `animeheaven.me`                                                                           | `192.99.9.229`           | 0                | Unreachable even with DoH.                                                                                 |
| `animeparadise.moe` / `api.`                                                               | `104.21.71.101`          | 0                | Timed out (8 s) even with DoH.                                                                             |
| `animeonsen.xyz` / `api.`                                                                  | `104.21.21.117`          | 200 / 403        | `api.animeonsen.xyz` returned 403; DASH + guest Bearer auth previously retired in revision 19.             |
| `anitaku.io` / `gogoanime3.co`                                                             | `104.21.40.64`           | 200 / 302        | Previously deferred (unfiltered search, rotating AES keys, heavy domain churn).                            |
| `kototv.to`                                                                                | `104.21.93.35`           | 200              | Left out: `player.kototv.to/embed/...` XOR-scrambles its config in `window.__P`.                           |
| `kotoplay.to`                                                                              | `172.67.165.153`         | 200              | Turnstile on frontend.                                                                                     |
| `anikoto.cc`                                                                               | `104.21.16.103`          | 200              | Embeds `player.apnshare.org` (previously rejected, 403).                                                   |
| `anidream.to`                                                                              | `104.21.78.168`          | 200              | Turnstile on frontend.                                                                                     |
| `yumezone.live`                                                                            | `172.67.210.138`         | 200              | SvelteKit SPA; scanned nodes expose only `/api/assets/frame/`, no open stream API.                         |
| `anivault.tv`                                                                              | `104.21.79.22`           | 200              | Miruro mirror (FMHY lists it beside `miruro.to`/`.cx`).                                                    |
| `anime.uniquestream.net`                                                                   | `104.26.8.81`            | 200              | Terms forbid bots/scraping (2026-12-25 intake).                                                            |
| `reanime.cz` / `reindex.to`                                                                | `172.67.213.69`          | 200              | `/episodes/1` and `/watch/...` return 401 Unauthorized (2026-12-25 intake).                                |
| `anixo.live` / `anixo.buzz`                                                                | `172.67.183.179`         | 200              | `X-Embed-Ticket` / `MANDATORY_HALT` (2026-12-25 intake).                                                   |
| `mkissa.to`                                                                                | `172.67.187.90`          | 200              | Already in Kunai (`allanime`).                                                                             |
| `anify.to` / `guts.to` / `zanix.tr`                                                        | —                        | 0 / no DNS / 530 | Unreachable or down.                                                                                       |
| `1anime.app` (`theindex.moe`)                                                              | —                        | 200              | Discovery/music/karaoke shell; no stream endpoint in SPA bundle.                                           |
| `all-wish.me` (`theindex.moe`)                                                             | —                        | 200              | SvelteKit SPA; no stream endpoint found in entry chunks.                                                   |
| `kawaiifu.com` / `animehub.ac` / `animetake.tv` / `kaido.to` / `an1me.nl` (`theindex.moe`) | —                        | 521/523/404/0    | Down or unreachable.                                                                                       |

## What was not checked

- `koianime` was swept on the 12 canonical sub titles (`providers:sweep koianime`); dub playback was
  verified in `mpv` on Frieren ep 1 (`exit=0`, `audio=[jpn,eng]`), not all 12 titles in dub mode.
- `all-wish.me` and `zen-bu.cc` lazy server-side/RSC routes were not traced with a headless browser.
- `aniraku.tech`'s `Yokan/flixcloud` `exit=4` failure inside `mpv` was not debugged past confirming
  HTTP 200 on master + inner media playlist, since `koianime` already provides FlixCloud cleanly at
  12/12 and 8.4 s median.
- Android/iPhone handoff was not tested for `koianime` (its proxy URLs require `Origin` and
  `Referer` headers, so it is desktop `mpv`/CLI-only unless relayed).
