---
"@kitsunekode/kunai": patch
---

Stremio addons play more streams and take one paste to add:

- Addon streams that redirect or use HLS playlists now play in both mpv and VLC through Kunai's local loopback relay, with private-network checks on every hop.
- Paste a `stremio://` link, home address, `/configure` page, or `manifest.json` URL in `kunai addons add` or Settings -> Sources. Kunai checks what the source offers in one line and asks before keeping it.
- Added, removed, and toggled sources take effect on the next video without a restart.
- Use `/add-source` from the command palette, or **Add a source** when no source has a film or episode.
