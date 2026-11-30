---
"@kitsunekode/kunai": patch
---

The shell no longer repaints for playback state writes that change nothing.

### Fixes

- Session state now compares the reduced snapshot before notifying subscribers,
  including structurally identical stream/track objects. Repeated mpv feedback,
  status, and track observations therefore collapse at the state boundary instead
  of each one triggering a full Ink render.
