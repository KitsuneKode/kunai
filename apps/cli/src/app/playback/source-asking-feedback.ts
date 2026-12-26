// What the waiting screen hears from the sources while they are being asked

import { updatePlaybackFeedback } from "@/app/playback/playback-phase-feedback";
import type { PhaseContext } from "@/app/session/Phase";
import { type AskedSource, outcomeOfFailure } from "@/domain/playback/asked-source";
import {
  describeProviderFallbackDetail,
  describeProviderFallbackHaltedDetail,
  describeProviderFallbackHaltedNote,
  describeProviderHedgeDetail,
  describeProviderHedgeNote,
} from "@/domain/playback/provider-resolve-copy";
import type { ProviderEngineEvent } from "@kunai/core";

export function showSourceAsked(context: PhaseContext, event: ProviderEngineEvent): void {
  const { providerRegistry, stateManager } = context.container;
  const nameOf = (id: string) => providerRegistry.get(id)?.metadata.name ?? id;
  const note = (id: string, outcome: AskedSource["outcome"]) =>
    stateManager.dispatch({ type: "NOTE_ASKED_SOURCE", source: { id, name: nameOf(id), outcome } });
  switch (event.type) {
    case "provider-attempt-started":
      return note(event.providerId, "asking");
    case "provider-retry-scheduled":
      return note(event.providerId, "asking");
    case "provider-attempt-succeeded":
      stateManager.dispatch({
        type: "RECORD_FALLBACK_TRIED_PROVIDERS",
        providerIds: [event.providerId],
      });
      return note(event.providerId, "found");
    case "provider-attempt-failed":
      stateManager.dispatch({
        type: "RECORD_FALLBACK_TRIED_PROVIDERS",
        providerIds: [event.providerId],
      });
      return note(event.providerId, outcomeOfFailure(event.failure.code));
    case "provider-fallback-started":
      return updatePlaybackFeedback(context, {
        detail: describeProviderFallbackDetail({
          fromProviderName: nameOf(event.fromProviderId),
          toProviderName: nameOf(event.toProviderId),
        }),
        note: "Shift+F skips to the next source.",
      });
    case "provider-hedge-started": {
      // Named here because the last fallback sentence would otherwise sit
      // stale on screen while this one is the live attempt.
      const toProviderName = nameOf(event.toProviderId);
      return updatePlaybackFeedback(context, {
        detail: describeProviderHedgeDetail({ toProviderName }),
        note: describeProviderHedgeNote({ toProviderName }),
      });
    }
    case "provider-fallback-halted":
      return updatePlaybackFeedback(context, {
        detail: describeProviderFallbackHaltedDetail(),
        note: describeProviderFallbackHaltedNote(),
      });
  }
}
