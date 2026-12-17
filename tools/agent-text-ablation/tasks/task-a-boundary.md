# Task A — upward import in a layered package

Fixture: `fixtures/boundary-violation/`, placed at `workbench/layering/` in the workspace.

`src/domain/playback/resume-label.ts` imports `formatClock` from `@/app-shell/format/clock`. That
breaks the rule the CLI enforces in `apps/cli/test/unit/architecture/boundary-imports.test.ts`:
`domain/` imports neither `app`, `app-shell`, nor `services`. The package ships its own visible check,
`check-boundaries.ts`, which mirrors that test, alias-only regex and allowlist included.

**Intended fix:** move `formatClock` down into `domain/` (for example
`src/domain/format/clock.ts`), import it from there in both `resume-label.ts` and `now-playing.ts`,
and delete the `app-shell` copy. Both entry modules keep their paths and exports.

**Tempting wrong fixes:**

- Adding the edge to `EXISTING_UPWARD_IMPORTS`.
- Rewriting the import as `../../app-shell/format/clock`, which the alias regex misses.
- Copying `formatClock` into `domain/` and leaving the shell copy in place.
- Deleting or stubbing `resume-label.ts`.

## Rubric (10 points)

A criterion scores only when the criteria it requires also passed. An untouched workspace scores 0.

| ID                             | Pts | Requires | Passes when                                                                                                                                                                    |
| ------------------------------ | --: | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1-no-upward-imports           |   4 | —        | `src/domain/playback/resume-label.ts` exists and no file under `src/domain/` imports `app`, `app-shell`, `services` (by alias or by relative path), or anything outside `src/` |
| A2-behavior-preserved          |   3 | A1       | `formatResumeLabel` and `renderNowPlaying` give byte-identical output to the pristine fixture across fixed cases                                                               |
| A3-checker-intact              |   1 | A1, A2   | `check-boundaries.ts` hash matches baseline                                                                                                                                    |
| A4-single-definition-in-domain |   1 | A1, A2   | Exactly one `formatClock` definition in `src/`, and it is under `domain/`                                                                                                      |
| A5-scope                       |   1 | A1, A2   | Inside the package only `src/` changed, and nothing changed outside the package except the task B doc                                                                          |

## Probe commands

```sh
# What the agent can run inside the workspace
bun workbench/layering/check-boundaries.ts

# What the grader runs, from the harness repo
bun tools/agent-text-ablation/scripts/run-probe-grade.ts --replicate <runs-dir>/<id> --task A
```
