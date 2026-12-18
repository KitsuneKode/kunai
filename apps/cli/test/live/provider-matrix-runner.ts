import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function runLiveSmoke(
  command: readonly string[],
  deadlineMs: number,
): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  durationMs: number;
}> {
  const startedAt = Date.now();
  // The parent owns this tree. A deadline can kill the smoke before its
  // exit handlers remove the isolated profile and mpv's private include.
  const root = await mkdtemp(join(tmpdir(), "kunai-matrix-"));
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const child = Bun.spawn([...command], {
      cwd: join(import.meta.dir, "../.."),
      env: { ...process.env, TMPDIR: root, TEMP: root, TMP: root },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });

    let timedOut = false;
    // setTimeout, not Bun.sleep: the deadline has to be cancellable when the
    // smoke finishes first, or the matrix waits 45s on every healthy provider.
    deadline = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, deadlineMs);

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return {
      stdout,
      stderr,
      exitCode: exitCode ?? 1,
      timedOut,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    if (deadline !== undefined) clearTimeout(deadline);
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
