---
"@kitsunekode/kunai": patch
---

Respect mpv’s configured HTTP backend during ordinary playback and omit unused
FFmpeg reconnect hints on curl-default builds. Keep addon files on FFmpeg when
curl support is detected so the redirect limit applies. Filter credentials from
mpv capability probes using the same rules as playback.
