/**
 * Fetch the whole commit history before a deployment builds.
 *
 * Vercel clones the last ten commits. The date of a guide is the date of the
 * last commit that touched it, so with ten commits almost no guide has one, and
 * the sitemap says nothing about what changed. This fetches the commits and
 * leaves out the old file contents.
 *
 * It never fails a build: without the history, pages simply carry no date.
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const REMOTE = "full-history";
const LIMIT_MS = 90_000;

/** Whether the history is complete afterwards. */
export async function fetchFullHistory(root: string, url: string): Promise<boolean> {
  const git = async (...args: string[]) =>
    (await run("git", args, { cwd: root, timeout: LIMIT_MS })).stdout.trim();
  const isShallow = async () => (await git("rev-parse", "--is-shallow-repository")) !== "false";
  try {
    if (!(await isShallow())) return true;
    const commit = await git("rev-parse", "HEAD");
    // Git only leaves out file contents for a remote it can ask for them later.
    await git("config", `remote.${REMOTE}.url`, url);
    await git("config", `remote.${REMOTE}.promisor`, "true");
    await git("config", `remote.${REMOTE}.partialclonefilter`, "blob:none");
    await git("fetch", "--quiet", "--no-tags", "--unshallow", "--filter=blob:none", REMOTE, commit);
    return !(await isShallow());
  } catch (error) {
    console.warn(`No full history, so pages carry no date: ${String(error).slice(0, 300)}`);
    return false;
  }
}

async function main() {
  const { VERCEL, VERCEL_GIT_REPO_OWNER, VERCEL_GIT_REPO_SLUG } = process.env;
  // Only on the build server. A contributor's shallow clone is theirs to change.
  if (!VERCEL) return;
  const owner = VERCEL_GIT_REPO_OWNER ?? "KitsuneKode";
  const name = VERCEL_GIT_REPO_SLUG ?? "kunai";
  const complete = await fetchFullHistory(
    path.resolve(import.meta.dir, "../../.."),
    `https://github.com/${owner}/${name}.git`,
  );
  console.log(complete ? "The full commit history is here." : "Building without page dates.");
}

if (import.meta.main) await main();
