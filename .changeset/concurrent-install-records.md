---
"@kitsunekode/kunai": patch
---

Make installation more reliable on Linux and macOS.

### Fixes

- Installing two versions at once can no longer discard an in-progress transaction while checking for abandoned downloads.
- The Linux installer recognizes musl when `ldd --version` prints its identity and exits with an error.
