---
"@kitsunekode/kunai": patch
---

Probe mpv's HTTP backend and stop emitting dead libavformat reconnect options
when mpv uses libcurl; older ffmpeg-backed mpv builds keep the legacy reconnect
ladder.
