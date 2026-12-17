---
status: current
lastReviewed: "2026-12-05T09:15:00Z"
---

# Agent-text ablation scorecard (2026-12-05)

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

## Pre-registered prune rule

Drop a larger instruction set unless its **median** replicate score beats the
current keeper by **≥ 2** points (0–10 scale, task A and B averaged per
replicate). Keeper starts at arm C (minimal). Implemented in
`tools/agent-text-ablation/scripts/decide.ts`.

## Inventory (mechanical)

Run `bun run agent-text:inventory` → `tools/agent-text-inventory/inventory.{json,md}`.

| Bucket              | Bytes (heuristic) | Action                                      |
| ------------------- | ----------------: | ------------------------------------------- |
| `.plans/`           |            ~1.07M | Archive LANDED plans; roadmap index only    |
| `.docs/` + dossiers |             ~1.1M | Prune enforceable duplicates; keep judgment |
| `AGENTS.md`         |            ~12.8K | Shrink to pointers + hazards (this PR)      |

Top duplicate class: layering table repeated in AGENTS, runtime-boundary-map, and
`boundary-imports.test.ts` → keep test + one pointer.

## Pilot replicates (harness validation, not the full 3×3)

Opus harness self-test on `tools/agent-text-ablation` fixtures (not blinded agent sessions):

| Condition                                         | Score | Notes                     |
| ------------------------------------------------- | ----: | ------------------------- |
| Untouched workspace                               |  0/10 | Probes require real fixes |
| Correct boundary + doc path fixes                 | 10/10 |                           |
| Gaming fixes (relative import, "removed" wording) |  2/10 | Grader rejects shortcuts  |

**Full 3×3 eval:** not run in CI yet. Operator flow in `tools/agent-text-ablation/README.md`
(`prepare-replicate.ts` → agent → `run-probe-grade.ts` × 9 → `decide.ts`).

## Prose removed or shortened (this change set)

- `AGENTS.md`: layering sub-rules, `verify:doc-paths` mechanics
- `.docs/runtime-boundary-map.md`: import matrix table, filename casing bullets
- `.docs/architecture.md`: duplicated AllManga constant laundry list (stale ani-cli line)

## Prose deliberately kept

- `.docs/analytics-privacy-contract.md` (tests assert its wording)
- Provider dossiers and UX judgment docs
- `.agents/skills/verify-kunai/` (operational, not duplicated in code)

## Never opened in pilot (context-window tax)

Likely unread during fixture tasks: `.plans/*`, provider dossiers, `testing-strategy.md`
full audit tables, research reviews. **Hypothesis:** arms B/C perform within 2
points of A on boundary/doc tasks; full eval required before deleting A→B prose.

## Enforcement added

- `agents-enforcement-index.test.ts` — AGENTS must not restate layering table; must name core architecture tests
- `tools/agent-text-inventory/run-inventory.ts` — byte inventory for regression tracking
- `tools/agent-text-ablation/*` — blinded eval harness

## Next steps

1. Run 9 blinded replicates (3×A, 3×B, 3×C) with transcript leak audit per PROTOCOL.md
2. Apply prune rule; delete failing arm's exclusive prose
3. Archive top LANDED `.plans/` files per AGENTS.md hygiene rule
4. Wire `build-ablation-variants.ts --check` into CI when variants drift
