import { scrubbedChildEnv } from "@/infra/os/child-env";

export type MpvProbeCommandResult = { readonly ok: boolean; readonly stdout: string };

/** Run one bounded, config-free mpv capability probe and capture stdout. */
export async function runMpvProbeCommand(
  argv: readonly string[],
  probeArg: "--vo=help" | "--list-options",
  timeoutMs = 1_500,
): Promise<MpvProbeCommandResult> {
  const failed: MpvProbeCommandResult = { ok: false, stdout: "" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // --no-config: the probe only inspects static capabilities; it must not load
    // the user's mpv.conf or scripts (slow, and a config error would read as absence).
    const proc = Bun.spawn([...argv, "--no-config", probeArg], {
      env: scrubbedChildEnv(),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    // The deadline bounds the whole probe, not just the process: after kill()
    // a pipe is not guaranteed to reach EOF (notably on Windows), and playback
    // startup awaits this before mpv launches.
    const deadline = new Promise<MpvProbeCommandResult>((resolve) => {
      timer = setTimeout(() => {
        try {
          proc.kill();
        } catch {
          // Process already exited.
        }
        resolve(failed);
      }, timeoutMs);
    });
    const completed = Promise.all([new Response(proc.stdout).text(), proc.exited]).then(
      ([stdout, code]) => ({ ok: code === 0, stdout }),
    );
    return await Promise.race([completed, deadline]);
  } catch {
    return failed;
  } finally {
    clearTimeout(timer);
  }
}
