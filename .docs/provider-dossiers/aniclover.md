---
status: current
lastReviewed: "2026-12-29"
---

# Aniclover dossier

> Agent-facing (L3). Never linked from published docs.

- **Provider ID:** `aniclover`
- **Lane:** anime, by AniList id
- **Module:** `packages/providers/src/aniclover/` (`manifest.ts`, `direct.ts`)
- **Tests:** `packages/providers/test/aniclover-direct.test.ts`
- **Primary domain:** `https://aniclover.cc`
- **Access:** Plain HTTP GET in Bun fetch with standard browser `Origin`, `Referer`, and `Sec-Fetch-*` headers plus the `ac_ss` session cookie returned by `/api/stream`. No CAPTCHA, Turnstile, proof of work, or login.

## Contract

- `GET https://aniclover.cc/api/stream?anilistId={id}&ep={ep}&track={sub|dub}`
- Returns `{ ok, track, streamUrl, subtitles, intro, outro }`.
- `streamUrl` and `subtitles[].url` are relative `/api/hls?t=...` endpoints on `https://aniclover.cc`.
- `/api/stream` sets `Set-Cookie: ac_ss=...; Path=/api; HttpOnly; Secure; SameSite=strict`. Sending that cookie with `Origin`, `Referer`, and `Sec-Fetch-*` headers yields HTTP 200 `#EXTM3U` and MPEG-TS (`0x47`) segments. Without `Sec-Fetch-*` headers or the `ac_ss` cookie, the endpoint answers HTTP 403 `Forbidden`.
- The session cookie is kept strictly in memory (keyed on `context.fetch ?? context`) and never persisted to disk.
- Because streams require `Cookie` and `Sec-Fetch-*` headers, playback is desktop `mpv`/CLI only (`relaySafe: false`, `localOnly: true`).

## Terms, robots, and independence

- `https://aniclover.cc/robots.txt` serves Cloudflare Managed content signals (`Content-Signal: search=yes,ai-train=no,use=reference`, `Allow: /`).
- `/terms`, `/tos`, `/terms-of-service`, `/privacy`, `/dmca`, `/about`, and `/legal` all return HTTP 404.
- **Independence note:** Because `aniclover.cc` proxies media through `/api/hls?t=...`, the true origin host is concealed. Observed dimensions (`1440x1080` on One Piece E1000, `1056x800` on Naruto E1) match HiAnime's recorded dimensions, though Aniclover carries **no** `h!anime.at` watermark and exposes 10–19 multi-language VTT subtitle tracks (vs HiAnime's 1 English VTT). Counted separately in the total qualifying list and flagged as concealed origin in the independent count.

## Live verification (2026-12-29)

- **Hand probe (12 titles):** **12/12 sub**, **4/4 dub**, median **1.67 s**, slowest **2.59 s** (1–19 VTT subtitle tracks, `intro`/`outro` timestamps returned).
- **`providers:sweep aniclover` (two rounds, 10-frame real `mpv` decode + full duration check):**
  - Round 1: **`12/12`**, median **`6.2 s`**.
  - Round 2: **`12/12`**, median **`6.7 s`**.
- **Extra 4 titles (`Jujutsu Kaisen`, `Steins;Gate`, `Vinland Saga`, `Your Name.`):** **`4/4`** (`6.9–9.7 s`).
- **Frame check:** `/var/tmp/kunai-frames-acl/00000001.png` (One Piece E1000, 1.64 MB) — crisp, clean 1440x1080 anime video, no watermark or placeholder.
- **Round 2 subtitle, 5-minute seek, cookie-expiry & leak audit (2026-12-29):**
  - `fetchRemoteSubtitle` (same-origin) downloaded VTT cleanly: **sub** 17,066 B (`mpv t=25s exit=0 4.3 s subLoaded=true`; `t=325s exit=0 4.3 s hasVideo=true hasAudio=true`); **dub** 3,954 B (`mpv t=25s exit=0 4.9 s subLoaded=true`; `t=325s exit=0 4.3 s hasVideo=true hasAudio=true`). Note: `t=325s` is a seek-and-decode check, not 5 real wall-clock minutes.
  - Redirect check: HTTP 200, `location=none` (never leaves `aniclover.cc`).
  - Cross-origin guard: `fetchRemoteSubtitle` sent only `["host"]` to `https://other-host.example/sub.vtt` — no `Cookie` or `Sec-Fetch-*` leaked.
  - Expired/invalid cookie: `/api/hls` returns **HTTP 403 `Forbidden`**. Added a 4-hour expiry headroom (`COOKIE_FRESH_HEADROOM_MS`) using `Max-Age`/`Expires` from `Set-Cookie` so new plays start with a fresh 24-hour cookie instead of one about to expire mid-film.
  - Redaction check: `redactDiagnosticValue` redacts `cookie` (`leaks=false`), while `redactBundleValue` in `apps/cli/src/services/diagnostics/bundle-redaction.ts` does **not** include `cookie`/`setcookie` in `SENSITIVE_CONTENT_KEYS` (`leaks=true` if called directly on raw unredacted objects — flagged for the shared diagnostics owner).
