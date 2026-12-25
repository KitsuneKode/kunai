---
"@kitsunekode/kunai": minor
---

YouTube playback is more dependable and adds native chapters, SponsorBlock skipping, audio-only mode, and opt-in DeArrow titles.

- Channel and playlist searches now query YouTube's own filters, and pasted YouTube links preserve video timestamps, open playlists as series, and open channel handles and IDs.
- Ended live recordings, upcoming events, DRM-protected videos, and missing formats fail closed with clear reasons instead of handing unplayable URLs to the player.
- 4K HDR formats carry dynamic range metadata, multi-audio videos lock onto the creator's original language by default, and creator chapters load into mpv alongside k-anonymous SponsorBlock skip segments (for both mpv and VLC).
- Added opt-in YouTube settings for audio-only playback (mpv and VLC) and DeArrow community titles.
