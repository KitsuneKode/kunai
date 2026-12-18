---
"@kitsunekode/kunai": patch
---

Offer Korean audio and subtitles in setup, settings and shell completions.
Show named dubs separately in Tracks and keep each language paired with its own source labels.
Keep the current resolution when switching languages if a matching stream is available.
Prefer a marked original audio track over a default dub in mpv and show measured
resolve times on healthy provider rows.

Switch to a waiting provider after a full attempt timeout. Keep trying alternatives
when two providers share one unreachable DNS host or a provider cancels itself.

Use YouTube's available audio languages when choosing a track, preserve explicit
format choices, and recognize portrait video and 4K labels when applying quality limits.
