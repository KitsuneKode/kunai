// mpv 0.42's libcurl backend owns HTTP(S) reads when available. The older
// ffmpeg/lavf reconnect AVOptions are then never consumed and mpv logs one
// "Could not set AVOption" line for each. Probe the backend once so launch and
// IPC loadfile options can omit those dead hints; older mpv builds keep the
// legacy ladder.

import type { MpvInvocation } from "./mpv-discovery";
import { runMpvProbeCommand } from "./mpv-probe-command";

export type MpvNetworkBackend = "curl" | "lavf";
type RunListOptions = (
  argv: readonly string[],
) => Promise<{ readonly ok: boolean; readonly stdout: string }>;

const cache = new Map<string, MpvNetworkBackend>();

export function parseMpvListOptionsCurlBackendEnabled(stdout: string): boolean {
  return /^\s*--curl-enabled\s+Flag\s+\(default:\s*yes\)\s*$/im.test(stdout);
}

export function clearMpvNetworkBackendCapabilityCache(): void {
  cache.clear();
}

async function defaultRunListOptions(argv: readonly string[]) {
  return await runMpvProbeCommand(argv, "--list-options", 1_500);
}

/**
 * Resolve the network backend mpv will use for Kunai-managed playback.
 * `curl` is selected only when mpv both exposes `--curl-enabled` and defaults
 * it on; builds that default it off because of the nested-IO FFmpeg bug stay
 * on the legacy lavf ladder. Even failed probes are cached for this process:
 * a false negative only preserves the old behavior, while re-spawning a slow
 * flatpak probe on every playback would be a startup regression.
 */
export async function probeMpvNetworkBackend(
  invocation: MpvInvocation | null,
  runListOptions: RunListOptions = defaultRunListOptions,
): Promise<MpvNetworkBackend> {
  if (!invocation) return "lavf";
  const key = invocation.argv.join("\0");
  const cached = cache.get(key);
  if (cached) return cached;
  const result = await runListOptions(invocation.argv);
  const backend: MpvNetworkBackend =
    result.ok && parseMpvListOptionsCurlBackendEnabled(result.stdout) ? "curl" : "lavf";
  cache.set(key, backend);
  return backend;
}
