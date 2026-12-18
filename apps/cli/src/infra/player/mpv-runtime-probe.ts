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
  const [hdrCapability, networkBackend] = invocation
    ? await Promise.all([
        options?.supportsGpuNext === undefined && (options?.hdrMode ?? "auto") !== "auto"
          ? probeMpvHdrCapability(invocation)
          : null,
        options?.networkBackend ?? probeMpvNetworkBackend(invocation),
      ])
    : [null, options?.networkBackend];
  return {
    ...options,
    networkBackend: networkBackend ?? "lavf",
    ...(hdrCapability ? { supportsGpuNext: hdrCapability.supportsGpuNext } : null),
  };
}
