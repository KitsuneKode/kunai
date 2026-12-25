---
"@kitsunekode/kunai": patch
---

When a stream fails in the player, Kunai now skips past sources whose only URLs already failed, demotes sources whose streams repeatedly fail to play or failed today's daily check, keeps healthy backup sources eligible after hedged resolves, and resumes mid-stream errors on another source at the same second without stopping at a single provider hop.
