import type { Container } from "@/container";
import type { StreamInfo } from "@/domain/types";
import type { PlaybackResolveOutput } from "@/services/playback/PlaybackResolveService";
import { resolveEffectiveProviderHealth } from "@/services/playback/provider-health-policy";
import {
  independentPlayersFirst,
  orderAfterFailedStart,
  orderProviderCandidates,
} from "@/services/playback/provider-ordering";
import { justFailed } from "@/services/playback/ProviderCandidatePlanner";

import type { PhoneAsked, PhoneAudio } from "./phone-types";

const NOT_REACHED = new Set(["network-error", "timeout", "provider-unavailable"]);

/** Why a source had nothing: its site could not be reached, or it does not have this title. */
export function whyNothing(
  attempts: PlaybackResolveOutput["attempts"] | undefined,
): PhoneAsked["state"] {
  const codes = (attempts ?? []).flatMap(({ failure }) => (failure ? [failure.code] : []));
  if (codes.length && codes.every((code) => code === "timeout")) return "timeout";
  return codes.length > 0 && codes.every((code) => NOT_REACHED.has(code))
    ? "unreachable"
    : "nothing";
}

/**
 * The order to ask in, from what this phone found out before: sources that keep failing go
 * last, because a network that blocks a site does so every time. Among the ones its own
 * player opens, those that have worked come first, the quickest at the top.
 */
export function bestFirst(
  ids: readonly string[],
  opensAlone: readonly string[],
  health: Pick<Container["providerHealth"], "get"> | undefined,
  now: Date = new Date(),
): readonly string[] {
  const known = ids.map((id) => {
    const stored = health?.get(id);
    const effective = resolveEffectiveProviderHealth(stored, now);
    const found =
      effective?.effectiveStatus === "healthy" && justFailed(stored, now)
        ? { ...effective, effectiveStatus: "degraded" as const }
        : effective;
    // A quick source that plays only through Kunai must not get ahead of these.
    return [
      id,
      found && !opensAlone.includes(id) ? { ...found, stored: undefined } : found,
    ] as const;
  });
  return independentPlayersFirst(orderProviderCandidates(ids, Object.fromEntries(known)));
}

/**
 * Where to ask, in order. A stream that would not start is often a slow site,
 * and its next file is as slow, so what was asked before comes after the others.
 */
export function browserSources(
  compatible: readonly string[],
  request: { providerId: string; source?: string; avoid?: string },
  asked: ReadonlySet<string>,
  failed: ReadonlySet<string>,
): string[] {
  const { providerId, source } = request;
  if (source) return compatible.includes(source) ? [source] : [];
  if (asked.size === 0) return [providerId];
  const others = compatible.filter((id) => id !== providerId && !asked.has(id));
  const ids =
    request.avoid && request.avoid !== providerId
      ? [providerId, ...others]
      : [...others, providerId];
  orderAfterFailedStart(ids, failed);
  return ids;
}

/** What the chosen stream speaks. A source without a dub answers with the original. */
export function spoken({ providerResolveResult, audioLanguages }: StreamInfo): PhoneAudio {
  const chosen = providerResolveResult?.streams.find(
    ({ id }) => id === providerResolveResult.selectedStreamId,
  );
  const says = chosen?.presentation ?? (audioLanguages?.includes("en") ? "dub" : "sub");
  return says === "dub" ? "dub" : "original";
}
