---
status: current
lastReviewed: "2026-11-30"
---

# Config Persistence Notes

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Config and small JSON state are written atomically so a crash mid-write never leaves a truncated
file behind.

- Writes go through `writeAtomicJson` in `apps/cli/src/infra/fs/atomic-json-write.ts`; it writes a
  sibling temp file and renames it over the target.
- Paths come from `getKunaiPaths()` in `packages/storage/src/paths.ts`; never hardcode `~/.config`.
- SQLite owns history and cache. These notes cover JSON config only.
