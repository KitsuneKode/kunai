---
"@kitsunekode/kunai": patch
---

YouTube videos start faster by looking each video up once instead of twice:

- Kunai hands mpv and VLC the video and audio addresses from its first yt-dlp lookup, and falls back to yt-dlp playback silently if an address expires or your network changes.
- Resting on a YouTube result starts the lookup before you press Enter.
- Kunai lets yt-dlp choose its own YouTube clients unless you set extra yt-dlp options, and backs off longer on each HTTP 429 response.
