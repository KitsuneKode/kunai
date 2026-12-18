---
"@kitsunekode/kunai": patch
---

Remove shared TMDB credentials from release builds. Catalog browsing uses keyless mirrors by default. For direct lookups, add a key in Settings → Accounts. To connect a TMDB account, set `KUNAI_TMDB_API_KEY` and restart Kunai. Existing sessions stay on disk while the key is missing.
