import type { HdrMode } from "@kunai/config";
import type { VideoDynamicRange } from "@kunai/types";

import type { MpvInvocation } from "./mpv-discovery";
import { runMpvProbeCommand } from "./mpv-probe-command";

export interface MpvHdrCapability {
  readonly supportsGpuNext: boolean;
  readonly probed: boolean;
}

export interface MpvHdrProbeDeps {
  readonly runHelp?: (
    argv: readonly string[],
  ) => Promise<{ readonly ok: boolean; readonly stdout: string }>;
  /** Capability cache. Defaults to the process cache unless `runHelp` is injected. */
  readonly cache?: Map<string, MpvHdrCapability>;
}

export interface ResolveMpvHdrArgsInput {
  readonly hdrMode?: HdrMode;
  readonly supportsGpuNext?: boolean;
}

let gpuNextCapabilityCache: Map<string, MpvHdrCapability> | undefined;

export function isHdrDynamicRange(value: VideoDynamicRange | undefined): boolean {
  return value === "hdr10" || value === "hlg" || value === "dolby-vision";
}

export function formatDynamicRangeBadge(value: VideoDynamicRange | undefined): string | undefined {
  if (value === "dolby-vision") return "DV";
  if (value === "hdr10") return "HDR10";
  if (value === "hlg") return "HLG";
  return undefined;
}

export function parseMpvVoHelpSupportsGpuNext(stdout: string): boolean {
  return /^\s*gpu-next\b/im.test(stdout);
}

export function clearMpvHdrCapabilityCache(): void {
  gpuNextCapabilityCache?.clear();
}

/**
 * Probe whether the discovered `mpv` binary ships `vo=gpu-next` (libplacebo).
 * Cached per invocation prefix so subsequent episodes pay zero spawn cost, and
 * fail-closed to `false` so older `mpv` builds never crash on unsupported flags.
 */
export async function probeMpvHdrCapability(
  invocation: MpvInvocation | null,
  deps: MpvHdrProbeDeps = {},
): Promise<MpvHdrCapability> {
  if (!invocation) return { supportsGpuNext: false, probed: false };
  const cacheKey = invocation.argv.join("\0");
  const cache = deps.cache ?? (deps.runHelp ? null : (gpuNextCapabilityCache ??= new Map()));
  const cached = cache?.get(cacheKey);
  if (cached) return cached;
  const result = await (deps.runHelp
    ? deps.runHelp(invocation.argv)
    : runMpvProbeCommand(invocation.argv, "--vo=help"));
  const capability: MpvHdrCapability = {
    supportsGpuNext: result.ok && parseMpvVoHelpSupportsGpuNext(result.stdout),
    probed: result.ok,
  };
  // Cache only a probe that completed. A timeout or spawn failure (a cold flatpak
  // start can exceed the deadline) would otherwise pin gpu-next off for the whole
  // process; the next launch retries instead.
  if (cache && capability.probed) {
    cache.set(cacheKey, capability);
  }
  return capability;
}

/**
 * Pure mpv CLI argument builder for HDR playback.
 *
 * - `auto` emits nothing. mpv already tone-maps HDR on SDR displays, and a
 *   forced `--vo` would override the user's `mpv.conf` and can leave a host
 *   whose gpu-next cannot initialise (no Vulkan, no MoltenVK) with no video.
 *   That also keeps a reused persistent mpv correct across SDR/HDR episodes.
 * - Explicit modes use libplacebo options (`--vo=gpu-next`,
 *   `--target-colorspace-hint`, `--tone-mapping=bt.2446a`) only when the probe
 *   found `vo=gpu-next` (mpv >= 0.35); older builds reject an unknown
 *   `--tone-mapping` value as a fatal option error.
 * - `tone-map` and `sdr-only` produce the same output; `sdr-only` additionally
 *   prefers SDR variants when a source is picked (see source-quality). Both pin
 *   BT.709/BT.1886 primaries and transfer so a `target-trc=pq` in mpv.conf
 *   cannot keep HDR output, and both options predate gpu-next.
 * - `--gamut-mapping-mode` is left at mpv's default (perceptual since 0.36);
 *   naming a value 0.35 does not know would abort launch.
 */
export function resolveMpvHdrArgs(input: ResolveMpvHdrArgsInput): readonly string[] {
  const mode: HdrMode = input.hdrMode ?? "auto";
  const isSdr = mode === "tone-map" || mode === "sdr-only";
  if (mode !== "passthrough" && !isSdr) return [];
  const canGpuNext = input.supportsGpuNext === true;
  return [
    ...(canGpuNext ? ["--vo=gpu-next", `--target-colorspace-hint=${isSdr ? "no" : "yes"}`] : []),
    ...(isSdr ? ["--target-prim=bt.709", "--target-trc=bt.1886"] : []),
    ...(isSdr && canGpuNext ? ["--tone-mapping=bt.2446a"] : []),
    "--hdr-compute-peak=yes",
  ];
}
