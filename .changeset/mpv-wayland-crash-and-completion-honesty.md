---
"@kitsunekode/kunai": patch
---

Fix mpv dying seconds into every playback on Wayland: force-window=yes instead of immediate, which tripped the libplacebo double color-management surface kill on gpu-next/vulkan (mpv#17641). Fix post-play reporting a crashed first-frame playback as "movie complete": a quit below the evidence floor is now honestly did-not-start.
