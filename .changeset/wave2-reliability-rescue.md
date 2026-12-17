---
"@kitsunekode/kunai": patch
---

Playback rescue, relay outage fallback, and honest provider health — plus a
structural cleanup of the largest provider adapters.

### Fixes

- **Frozen streams now rescue themselves.** A stream that froze mid-playback —
  including the trickling-server shape where bytes keep dripping in but the
  picture never moves — previously sat frozen forever with no failover. The
  watchdog now treats a media clock frozen for 30+ seconds as ground truth
  whatever the bytes are doing, reloads the stream in place, and fails over to
  the next source when reloading does not help.
- **A dead relay deployment no longer poisons relay-routed providers.** A
  crashed or unresponsive relay host (serverless platform failures included)
  now falls back to direct connections under `fallbackToDirect` instead of
  failing every relay-routed resolve. Genuine upstream failures through a
  healthy relay stay final exactly as before. When the fallback engages, a
  warning in diagnostics names the real fix: redeploy the relay or turn it
  off in settings → providers → relay.
- **Provider health readings now age out.** One transient failure no longer
  stains a provider's picker row forever — failure evidence expires on the
  same horizon the status ladder already used, and aged-out rows say so
  honestly instead of warning indefinitely or claiming a success that never
  happened.
- VidLink's decrypted-stream memory cache no longer grows past its cap when
  re-reading persisted entries, and playback completion math rejects
  NaN/Infinity durations instead of corrupting watch state.

### Internal

- The three largest provider adapters were decomposed into single-owner
  modules (miruro −27%, allmanga −18%, rivestream −10%), executable
  architecture invariants now prove every runtime cache is bounded, 52 landed
  planning docs were archived, and provider health gained a rolling median
  resolve-latency signal for fallback ordering.
