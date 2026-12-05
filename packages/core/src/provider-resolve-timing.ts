import type { ProviderHealthDelta, ProviderId, ProviderResolveResult } from "@kunai/types";

export function elapsedMs(startedAt: string, finishedAt: string): number {
  const started = Date.parse(startedAt);
  const finished = Date.parse(finishedAt);
  if (!Number.isFinite(started) || !Number.isFinite(finished)) return 0;
  return Math.max(0, finished - started);
}

export function healthDeltaWithResolveMs(
  delta: ProviderHealthDelta | undefined,
  providerId: ProviderId,
  at: string,
  outcome: ProviderHealthDelta["outcome"],
  resolveMs: number,
): ProviderHealthDelta {
  return delta ? { ...delta, resolveMs } : { providerId, outcome, at, resolveMs };
}

export function withAttemptResolveMs(
  result: ProviderResolveResult,
  providerId: ProviderId,
  at: string,
  outcome: ProviderHealthDelta["outcome"],
  resolveMs: number,
): ProviderResolveResult {
  return {
    ...result,
    healthDelta: healthDeltaWithResolveMs(result.healthDelta, providerId, at, outcome, resolveMs),
  };
}
