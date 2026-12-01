---
"@kitsunekode/kunai": patch
---

Balanced playback startup now keeps its 1080p promise.

### Fixes

- `balanced` startup no longer drifts to 2160p just because a provider lists a
  higher rung. Kunai picks the best ready stream at or below 1080p first, only
  stepping above 1080p when no such rung exists; `quality-first` and explicit
  quality pins still opt into higher playback.
- HiAnime and AnimeGG resolve gates no longer spend their probe budget on a
  dead host's sibling quality rungs: a host-scoped refusal skips that host and
  the walk reaches the next host instead of ending exhausted.
