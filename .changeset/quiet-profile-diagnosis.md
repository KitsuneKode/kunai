---
"@kitsunekode/kunai": patch
---

Fix first-run permission checks in `kunai doctor`.

### Fixes

- A new profile can start inside nested folders that do not exist yet. Doctor checks the nearest existing directory without writing files and reports paths blocked by regular files.
