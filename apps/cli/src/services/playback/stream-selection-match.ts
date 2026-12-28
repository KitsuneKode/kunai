import type { StreamInfo } from "@/domain/types";
import type { ProviderResolveResult } from "@kunai/types";

import type { PlaybackResolveInput } from "./PlaybackResolveService";

export function providerScopedSelection(
  input: Pick<PlaybackResolveInput, "providerId" | "selectedSourceId" | "selectedStreamId">,
  providerId: string,
): Pick<PlaybackResolveInput, "selectedSourceId" | "selectedStreamId"> {
  if (providerId !== input.providerId) return {};
  return {
    selectedSourceId: input.selectedSourceId,
    selectedStreamId: input.selectedStreamId,
  };
}

export function inventoryMatchesSelection(
  inventory: { readonly streams: readonly { readonly id: string; readonly sourceId?: string }[] },
  input: Pick<PlaybackResolveInput, "selectedSourceId" | "selectedStreamId">,
): boolean {
  if (
    input.selectedStreamId &&
    !inventory.streams.some((stream) => stream.id === input.selectedStreamId)
  ) {
    return false;
  }
  if (
    input.selectedSourceId &&
    !inventory.streams.some((stream) => stream.sourceId === input.selectedSourceId)
  ) {
    return false;
  }
  return true;
}

export function cachedStreamMatchesSelection(
  stream: StreamInfo,
  input: Pick<PlaybackResolveInput, "selectedSourceId" | "selectedStreamId">,
): boolean {
  const result = stream.providerResolveResult;
  if (!result) return true;
  if (input.selectedStreamId && result.selectedStreamId !== input.selectedStreamId) return false;
  if (input.selectedSourceId) {
    const selected = result.streams.find((candidate) => candidate.id === result.selectedStreamId);
    if (selected?.sourceId !== input.selectedSourceId) {
      return false;
    }
  }
  return true;
}

export function providerResultHasDeferredStream(result: ProviderResolveResult): boolean {
  return result.streams.some((stream) => Boolean(stream.deferredLocator));
}

export function isBlockedStreamUrl(
  url: string | undefined,
  blockedStreamUrls?: readonly string[],
): boolean {
  return Boolean(url && blockedStreamUrls?.includes(url));
}
