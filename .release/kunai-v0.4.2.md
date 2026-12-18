# Kunai 0.4.2

Respect mpv’s configured HTTP backend during ordinary playback and omit unused
FFmpeg reconnect hints on curl-default builds. Keep addon files on FFmpeg when
curl support is detected so the redirect limit applies. Filter credentials from
mpv capability probes using the same rules as playback.

Make installation more reliable on Linux and macOS.

### Fixes

- Installing two versions at once can no longer discard an in-progress transaction while checking for abandoned downloads.
- Retrying an interrupted installation cleans up abandoned temporary records and tolerates concurrent removal of the empty transaction directory.
- The Linux installer recognizes musl when `ldd --version` prints its identity and exits with an error.

Offer Korean audio and subtitles in setup, settings and shell completions.
Show named dubs separately in Tracks and keep each language paired with its own source labels.
Keep the current resolution when switching languages if a matching stream is available.
Prefer a marked original audio track over a default dub in mpv and show measured
resolve times on healthy provider rows.

Switch to a waiting provider after a full attempt timeout. Keep trying alternatives
when two providers share one unreachable DNS host or a provider cancels itself.

Use YouTube's available audio languages when choosing a track, preserve explicit
format choices, and recognize portrait video and 4K labels when applying quality limits.

Fix first-run permission checks in `kunai doctor`.

### Fixes

- A new profile can start inside nested folders that do not exist yet. Doctor checks the nearest existing directory without writing files and reports paths blocked by regular files.

Remove shared TMDB credentials from release builds. Catalog browsing uses keyless mirrors by default. For direct lookups, add a key in Settings → Accounts. To connect a TMDB account, set `KUNAI_TMDB_API_KEY` and restart Kunai. Existing sessions stay on disk while the key is missing.
