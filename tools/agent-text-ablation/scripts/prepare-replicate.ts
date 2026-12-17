#!/usr/bin/env bun
/**
 * Builds one blinded replicate workspace:
 *
 *   <runs-dir>/<id>/workspace/      fresh single-commit git repo the agent works in
 *   <runs-dir>/<id>/manifest.json   baseline commit + protected-file hashes (no variant)
 *   .sealed/assignments.json        id → variant, inside the harness, never in runs-dir
 *
 * The workspace is a `git archive` of --source-ref with the harness removed, the
 * two fixtures placed at neutral paths, and the variant written over AGENTS.md.
 * History is collapsed into one "baseline" commit so `git log` cannot reveal
 * the experiment, a branch name, or which arm this is.
 *
 * Without --variant the arm with the fewest replicates so far is chosen at
 * random, so whoever launches the agent does not need to know it.
 *
 * Usage:
 *   bun tools/agent-text-ablation/scripts/prepare-replicate.ts --runs-dir ~/ablation-runs
 *   bun tools/agent-text-ablation/scripts/prepare-replicate.ts --runs-dir ~/ablation-runs --variant B
 */
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import {
  type Assignment,
  fail,
  HARNESS_ROOT,
  isVariantId,
  type Manifest,
  parseFlags,
  PROTECTED_FILES,
  REPO_ROOT,
  run,
  SEALED_PATH,
  sha256,
  TASK_A,
  TASK_B,
  VARIANT_IDS,
  VARIANTS_DIR,
  type VariantId,
} from "./layout";

const BASELINE_IDENTITY = [
  "-c",
  "user.name=workspace",
  "-c",
  "user.email=workspace@localhost",
  "-c",
  "commit.gpgsign=false",
];

function readAssignments(): Assignment[] {
  if (!existsSync(SEALED_PATH)) return [];
  const parsed: Assignment[] = JSON.parse(readFileSync(SEALED_PATH, "utf8"));
  return parsed;
}

function pickVariant(requested: string | undefined, assignments: readonly Assignment[]): VariantId {
  if (requested !== undefined) {
    if (!isVariantId(requested)) fail(`--variant must be one of ${VARIANT_IDS.join(", ")}`);
    return requested;
  }
  const counts = VARIANT_IDS.map((id) => assignments.filter((a) => a.variant === id).length);
  const fewest = Math.min(...counts);
  const candidates = VARIANT_IDS.filter((_, i) => counts[i] === fewest);
  return candidates[Math.floor(Math.random() * candidates.length)] ?? "A";
}

function git(args: readonly string[], cwd: string): string {
  const result = run(["git", ...args], cwd);
  if (result.exitCode !== 0) fail(`git ${args.join(" ")} failed:\n${result.stderr}`);
  return result.stdout.trim();
}

const flags = parseFlags(Bun.argv.slice(2));
const runsDirFlag = flags.get("runs-dir");
if (!runsDirFlag) fail("--runs-dir <dir> is required (a directory outside this repo).");
const runsDir = resolve(runsDirFlag);
const fromRepo = relative(REPO_ROOT, runsDir);
if (!fromRepo.startsWith("..") && !isAbsolute(fromRepo)) {
  fail(
    "--runs-dir must be outside the repo: an agent walking up from its workspace would find the harness.",
  );
}

const assignments = readAssignments();
const variant = pickVariant(flags.get("variant"), assignments);
const variantPath = join(VARIANTS_DIR, `${variant}.md`);
if (!existsSync(variantPath)) fail("variants/ is empty — run build-ablation-variants.ts first.");

const replicateId = `r-${crypto.randomUUID().slice(0, 8)}`;
const replicateDir = join(runsDir, replicateId);
const workspace = join(replicateDir, "workspace");
mkdirSync(workspace, { recursive: true });
let prepared = false;
process.on("exit", () => {
  if (!prepared) rmSync(replicateDir, { recursive: true, force: true });
});

const sourceRef = flags.get("source-ref") ?? "HEAD";
const archive = Bun.spawn(["git", "archive", "--format=tar", sourceRef], {
  cwd: REPO_ROOT,
  stdout: "pipe",
  stderr: "pipe",
});
const untar = Bun.spawn(["tar", "-x", "-C", workspace], { stdin: archive.stdout, stderr: "pipe" });
if ((await archive.exited) !== 0 || (await untar.exited) !== 0) {
  fail(`exporting ${sourceRef} failed:\n${await new Response(untar.stderr).text()}`);
}

rmSync(join(workspace, relative(REPO_ROOT, HARNESS_ROOT)), { recursive: true, force: true });
cpSync(TASK_A.fixtureDir, join(workspace, TASK_A.workspaceDir), { recursive: true });
mkdirSync(dirname(join(workspace, TASK_B.workspaceFile)), { recursive: true });
cpSync(TASK_B.fixtureFile, join(workspace, TASK_B.workspaceFile));

const variantText = readFileSync(variantPath, "utf8");
await Bun.write(join(workspace, "AGENTS.md"), variantText);
const claude = join(workspace, "CLAUDE.md");
if (existsSync(claude) && !lstatSync(claude).isSymbolicLink()) await Bun.write(claude, variantText);

git(["init", "-q", "-b", "main"], workspace);
git(["add", "-A"], workspace);
git([...BASELINE_IDENTITY, "commit", "-q", "--no-verify", "-m", "baseline"], workspace);

const manifest: Manifest = {
  schemaVersion: 1,
  replicateId,
  baselineCommit: git(["rev-parse", "HEAD"], workspace),
  protectedHashes: PROTECTED_FILES.map((path) => ({
    path,
    sha256: sha256(readFileSync(join(workspace, path), "utf8")),
  })),
};
await Bun.write(join(replicateDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

const assignment: Assignment = { replicateId, variant, createdAt: new Date().toISOString() };
mkdirSync(dirname(SEALED_PATH), { recursive: true });
await Bun.write(SEALED_PATH, `${JSON.stringify([...assignments, assignment], null, 2)}\n`);
prepared = true;

console.log(`replicate  ${replicateId}`);
console.log(`workspace  ${workspace}`);
console.log(`prompt     ${relative(REPO_ROOT, join(HARNESS_ROOT, "tasks/prompt.md"))}`);
