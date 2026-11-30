import type { MpvInvocation } from "./mpv-discovery";
import { probeMpvHdrCapability } from "./mpv-hdr";
import { probeMpvNetworkBackend, type MpvNetworkBackend } from "./mpv-network-backend";
import type { MpvRuntimeOptions } from "./mpv-runtime-options";

export type ResolvedMpvRuntimeOptions = MpvRuntimeOptions & {
  readonly networkBackend: MpvNetworkBackend;
};

/** Probe independent mpv capabilities together and fold them into launch options. */
export async function resolveMpvRuntimeOptions(
  options: MpvRuntimeOptions | undefined,
  invocation: MpvInvocation | null,
): Promise<ResolvedMpvRuntimeOptions> {
  const probeHdr =
    invocation !== null &&
    options?.supportsGpuNext === undefined &&
    options?.hdrMode !== undefined &&
    options.hdrMode !== "auto";
  const probeNetwork = invocation !== null && options?.networkBackend === undefined;
  const [hdrCapability, networkBackend] = await Promise.all([
    probeHdr && invocation ? probeMpvHdrCapability(invocation) : null,
    probeNetwork && invocation ? probeMpvNetworkBackend(invocation) : null,
  ]);
  return {
    ...options,
    networkBackend: options?.networkBackend ?? networkBackend ?? "lavf",
    ...(hdrCapability ? { supportsGpuNext: hdrCapability.supportsGpuNext } : null),
  };
}
