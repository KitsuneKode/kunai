---
"@kitsunekode/kunai": patch
---

YouTube videos start faster by looking each video up once instead of twice:

- Kunai hands mpv and VLC the video and audio addresses from its first yt-dlp lookup, and falls back to yt-dlp playback silently if an address expires or your network changes.
- Resting on a YouTube result starts the lookup before you press Enter.
- When YouTube says it is getting too many requests, Kunai waits longer each time before it asks again.

Films, episodes and videos with autoplay on also open without waiting for their subtitles to download. The subtitles join as soon as they arrive.
