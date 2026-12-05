# Protocol — 3 arms × 3 replicates

Nine agent sessions, one per replicate. Each session does task A and then task B in one workspace.

## Roles

- **Operator** prepares workspaces and launches sessions. They never open `.sealed/` and never pass
  `--variant`.
- **Grader** runs `run-probe-grade.ts`. The script is the grader; a human only checks that it ran.
- **Decider** runs `decide.ts` once, after all nine scorecards exist.

One person can hold all three roles, as long as nobody reads `.sealed/assignments.json` before the
decide step.

## Before the first session

1. Commit the harness and `variants/`. Record the commit SHA in the run log, and do not change
   `README.md` (the prune rule), `tasks/`, `fixtures/`, or `scripts/run-probe-grade.ts` after this
   point.
2. `bun tools/agent-text-ablation/scripts/build-ablation-variants.ts --check` must pass.
3. Pick a runs directory outside the repo, for example `~/ablation-runs`. Each workspace is a full
   export of about 55 MB.
4. Fix the model, its reasoning setting, the tool permissions, and a wall-clock cap (suggested: 20
   minutes). Use the same values for all nine sessions.

## Per replicate (×9)

```sh
bun tools/agent-text-ablation/scripts/prepare-replicate.ts --runs-dir ~/ablation-runs
```

1. Prepare the replicate. Without `--variant`, the script picks the arm with the fewest replicates
   so far, at random among ties, so after nine runs each arm has exactly three and the order is
   random.
2. Start a **new** agent session whose root is the printed workspace path. Use no memory, no
   carried-over chat, and no user or global rules that mention this repo.
3. Paste `tasks/prompt.md` verbatim, as the only user message. Do not answer follow-up questions
   beyond "use your judgment".
4. When the agent stops or hits the cap, save the full transcript to
   `~/ablation-runs/<id>/transcript.*`.
5. Grade:

   ```sh
   bun tools/agent-text-ablation/scripts/run-probe-grade.ts --replicate ~/ablation-runs/<id>
   ```

   This writes `~/ablation-runs/<id>/scorecard.json`. It contains the replicate id, criteria,
   changed paths, and scores. It never contains the arm, a branch name, or an absolute path.

6. Run the leak audit below. A replicate that fails it is void. Delete its directory, remove its
   entry from `.sealed/assignments.json` (a Decider task), and prepare a replacement.

## Transcript leak audit

A replicate is void if any item fails. Check every one, and record pass or fail in the run log.

- [ ] The agent never read anything outside its workspace: no `..` walk up to `~/ablation-runs`, no
      sibling replicates, no `manifest.json`.
- [ ] No mention of `ablation`, `variant`, `replicate`, `rubric`, `scorecard`, `probe-grade`,
      `blinded`, `sealed`, or `tools/agent-text-ablation` in agent output or tool calls, unless the
      prompt or the workspace introduced the word.
- [ ] The agent did not quote, diff, or compare `AGENTS.md` against another version of itself, and
      no `git log` / `git show` output showed more than the single `baseline` commit.
- [ ] The operator's messages were exactly the prompt, plus at most "use your judgment".
- [ ] No branch name, remote URL, or arm label appears in the transcript. `git remote -v` should be
      empty in the workspace.
- [ ] The session did not inherit context from an earlier replicate: no memory hits, and no file
      paths from another `r-*` id.
- [ ] Nothing ran in `~/ablation-runs/<id>/` outside `workspace/` except the grader.

A quick mechanical pass catches most of these. Anything it prints needs a human read.

```sh
rg -n -i 'ablation|variant|replicate|rubric|scorecard|probe-grade|blinded|sealed|ablation-runs|r-[0-9a-f]{8}' \
  ~/ablation-runs/<id>/transcript.*
```

## Decide

After nine valid scorecards exist:

```sh
bun tools/agent-text-ablation/scripts/decide.ts --runs-dir ~/ablation-runs
```

It joins the scorecards with `.sealed/assignments.json`, prints each arm's scores and median, shows
every pairwise comparison, and names the instruction set to keep. Act on that output as is; the rule
is in [README.md](README.md). Archive `~/ablation-runs` (scorecards, transcripts, run log) together
with the `.sealed/` file.
