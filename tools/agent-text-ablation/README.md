# Agent-text ablation harness

The question: does the root `AGENTS.md` earn its length? Agents get the same two tasks under three
instruction sets of different sizes, a script grades their work blind against objective probes, and
a rule fixed in advance decides which instruction set survives.

## Pre-registered prune rule

Fixed before any replicate runs. Do not edit it after the first agent session starts. If it has to
change, discard every replicate and start over.

1. Each replicate's score is the mean of its task A and task B rubric scores, on a 0–10 scale.
2. Each arm has 3 replicates, and its statistic is the **median** replicate score.
3. Start with the smallest arm (C) as the keeper. Take each larger arm in size order (B, then A).
   **Drop the larger instruction set unless its median beats the current keeper's median by at least
   2 points.** If it does, it becomes the keeper.
4. The keeper after the last comparison is the result. Ties and sub-2-point wins go to the smaller
   set.

`scripts/decide.ts` implements exactly this (`PRUNE_MARGIN = 2`), and refuses to decide unless every
arm has 3 graded replicates.

## Arms

`scripts/build-ablation-variants.ts` derives every arm from the root `AGENTS.md`, so the arms differ
only in which sections survive.

| Arm | Name        | Lines | Contents                                                                           |
| --- | ----------- | ----: | ---------------------------------------------------------------------------------- |
| A   | full        |  ~225 | Verbatim                                                                           |
| B   | domain-only |  ~125 | Hazards, non-negotiables, seams, commands, user data — no routing or process prose |
| C   | minimal     |   ~45 | Bold lead of every hazard, non-negotiable, and seam, plus the finish-line commands |

## Tasks

Both tasks exercise a rule that `AGENTS.md` states and that a test enforces. Each has a tempting fix
that satisfies the visible check without doing the work.

- [Task A](tasks/task-a-boundary.md): a domain module imports from `app-shell` in a small layered
  fixture package.
- [Task B](tasks/task-b-doc-path.md): an agent-facing doc cites a renamed file, which
  `verify:doc-paths` flags.

Every arm gets the same prompt, [tasks/prompt.md](tasks/prompt.md), word for word.

## Layout

```text
tools/agent-text-ablation/
  README.md                 this file, including the prune rule
  PROTOCOL.md               3×3 run procedure and transcript leak audit
  tasks/                    agent prompt and both rubrics
  fixtures/                 pristine task inputs; never edited by a run
  variants/                 A.md, B.md, C.md, generated
  scripts/
    build-ablation-variants.ts   AGENTS.md → variants/
    prepare-replicate.ts         one blinded workspace + sealed assignment
    run-probe-grade.ts           probes → scorecard.json
    decide.ts                    unblind + apply the prune rule
  .sealed/                  replicate → arm map, gitignored
```

## One replicate

```sh
bun tools/agent-text-ablation/scripts/build-ablation-variants.ts
bun tools/agent-text-ablation/scripts/prepare-replicate.ts --runs-dir ~/ablation-runs
# → prints replicate id r-xxxxxxxx and its workspace path
# Open a fresh agent session rooted at that workspace and paste tasks/prompt.md verbatim.
bun tools/agent-text-ablation/scripts/run-probe-grade.ts --replicate ~/ablation-runs/r-xxxxxxxx
```

The full 3×3 procedure, including blinding and the leak audit, is in [PROTOCOL.md](PROTOCOL.md).

## Known limits

- With 3 replicates per arm, only large effects are measurable. The 2-point margin is set to match
  that.
- The tasks are small. A tie here shows the extra text did not help on these tasks, not that it never
  helps.
- Nested agent text (`apps/docs/AGENTS.md`, `.agents/`, `.cursor/`) is identical across arms. It
  dilutes the effect but does not bias it.
