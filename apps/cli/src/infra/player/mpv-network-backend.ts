// mpv 0.42's libcurl backend owns HTTP(S) reads when available. The older
// ffmpeg/lavf reconnect AVOptions are then never consumed and mpv logs one
// "Could not set AVOption" line for each. Probe the backend once so launch and
// IPC loadfile options can omit those dead hints; older mpv builds keep the
// legacy ladder.

import type { MpvInvocation } from "./mpv-discovery";
import { runMpvProbeCommand } from "./mpv-probe-command";

// Distinguish a disabled default from an older build that rejects the option.
// A user config can enable curl on a build where it defaults to off.
export type MpvNetworkBackend = "curl" | "curl-off" | "lavf" | "unknown";
type RunListOptions = (
  argv: readonly string[],
) => Promise<{ readonly ok: boolean; readonly stdout: string }>;

let cache: Map<string, MpvNetworkBackend> | undefined;

export function parseMpvNetworkBackend(stdout: string): MpvNetworkBackend {
  const flag = /^\s*--curl-enabled\s+Flag\s+\(default:\s*(yes|no)\)\s*$/im.exec(stdout);
  if (!flag) {
    if (/^\s*--curl-enabled\b/im.test(stdout)) return "unknown";
    return /^\s*--\w/m.test(stdout) ? "lavf" : "unknown";
  }
  return flag[1]?.toLowerCase() === "yes" ? "curl" : "curl-off";
}

export function shouldDisableCurlForAddon(backend: MpvNetworkBackend | undefined): boolean {
  // A timeout cannot prove curl is absent. Prefer an unsupported-option
  // error on an unprobed old build to following an addon redirect.
  return backend !== undefined && backend !== "lavf";
}

export function clearMpvNetworkBackendCapabilityCache(): void {
  cache?.clear();
}

/**
 * Inspect the build default without loading user settings. Cache even failed
 * probes to avoid re-spawning a slow Flatpak launcher on every playback.
 */
export async function probeMpvNetworkBackend(
  invocation: MpvInvocation | null,
  runListOptions?: RunListOptions,
): Promise<MpvNetworkBackend> {
  if (!invocation) return "lavf";
  const key = invocation.argv.join("\0");
  const store = (cache ??= new Map());
  const cached = store.get(key);
  if (cached) return cached;
  const result = await (runListOptions
    ? runListOptions(invocation.argv)
    : runMpvProbeCommand(invocation.argv, "--list-options"));
  const backend = result.ok ? parseMpvNetworkBackend(result.stdout) : "unknown";
  store.set(key, backend);
  return backend;
}
