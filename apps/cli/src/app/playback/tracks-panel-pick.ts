import { applyUserProviderSwitch } from "@/app/playback/playback-provider-switch";
import { buildSourceInventoryCacheInput } from "@/app/playback/playback-source-cache-invalidation";
import { invalidateTitlePlaybackCaches } from "@/app/playback/playback-title-cache-invalidation";
import {
  buildStreamInventoryView,
  collectSubtitleTracks,
  streamSelectionFromStream,
  type StreamSelectionIntent,
} from "@/app/playback/source-quality";
import type { Container } from "@/container";
import { audioPreferenceFromStreamCandidate } from "@/domain/media/audio-track-preference";
import type { DecodedTrackSelection } from "@/domain/playback/track-capabilities";
import type { EpisodeInfo, TitleInfo } from "@/domain/types";
import { mergeSubtitleTracks } from "@/subtitle";

import { playbackSubtitlePreference } from "./playback-profile-context";
import { chooseSearchLanguage, offerAutomaticSearch } from "./subtitle-prompt";
import { searchPlaybackSubtitles } from "./subtitle-search";

export type TracksPanelPickContext = {
  readonly container: Container;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly currentProviderId: string;
  readonly resumeSeconds: number;
  readonly reason: string;
  readonly playbackSourceKind?: "local" | "provider";
};

export type TracksPanelPickResult =
  | { readonly kind: "noop" }
  | { readonly kind: "provider-switch"; readonly providerId: string }
  | { readonly kind: "audio-mode-switch"; readonly audioMode: "sub" | "dub" }
  | {
      readonly kind: "cross-provider-source";
      readonly providerId: string;
      readonly sourceId: string;
    }
  | {
      readonly kind: "stream-selection";
      readonly section: DecodedTrackSelection["section"];
      readonly selection: StreamSelectionIntent;
    }
  | {
      readonly kind: "stale-pick";
      readonly section: DecodedTrackSelection["section"];
      readonly reason: string;
    }
  | {
      readonly kind: "subtitle-switch";
      readonly applied: boolean;
      readonly label: string;
    };

export type TrackPickTransitionContext = {
  readonly titleId: string;
  readonly season: number;
  readonly episode: number;
  readonly fromProvider?: string;
  readonly provider?: string;
  readonly sourceId?: string;
  readonly streamId?: string;
  readonly audioMode?: "sub" | "dub";
};

export function buildTrackPickTransitionContext(input: {
  readonly titleId: string;
  readonly episode: EpisodeInfo;
  readonly selection: StreamSelectionIntent;
  readonly fromProviderId: string;
}): TrackPickTransitionContext {
  const base = {
    titleId: input.titleId,
    season: input.episode.season,
    episode: input.episode.episode,
  };

  if (input.selection.crossProviderSource) {
    return {
      ...base,
      fromProvider: input.fromProviderId,
      provider: input.selection.crossProviderSource.providerId,
      sourceId: input.selection.crossProviderSource.sourceId,
    };
  }
  if (input.selection.providerId) {
    return {
      ...base,
      fromProvider: input.fromProviderId,
      provider: input.selection.providerId,
    };
  }
  if (input.selection.sourceId) return { ...base, sourceId: input.selection.sourceId };
  if (input.selection.streamId) return { ...base, streamId: input.selection.streamId };
  if (input.selection.audioMode) return { ...base, audioMode: input.selection.audioMode };
  return base;
}

export async function resolveTracksPanelPick(
  picked: DecodedTrackSelection,
  selection: StreamSelectionIntent | null,
  context: TracksPanelPickContext,
): Promise<TracksPanelPickResult> {
  const { container, title, episode, currentProviderId } = context;
  if (
    context.playbackSourceKind === "local" ||
    container.stateManager.getState().stream?.playbackSourceKind === "local" ||
    title.launchSource === "offline-library"
  ) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Change audio and subtitles in the player. Stream the title to change its source.",
    });
    return { kind: "noop" };
  }

  if (picked.section === "quality" && selection?.automaticQuality) {
    const stream = container.stateManager.getState().stream;
    const result = stream?.providerResolveResult;
    const active = result?.streams.find((row) => row.id === result.selectedStreamId);
    container.stateManager.dispatch({
      type: "SET_SESSION_TRACK_PREFERENCES",
      preferences: { quality: "best" },
    });
    return {
      kind: "stream-selection",
      section: "quality",
      selection: { sourceId: active?.sourceId ?? null, streamId: null, automaticQuality: true },
    };
  }

  if (picked.section === "provider" && selection?.providerId) {
    if (selection.providerId === currentProviderId) {
      return { kind: "noop" };
    }
    await applyUserProviderSwitch({
      container,
      fromProviderId: currentProviderId,
      toProviderId: selection.providerId,
      title,
      episode,
      mode: container.stateManager.getState().mode,
    });
    container.diagnosticsService.record({
      category: "playback",
      operation: "playback.track-switch",
      message: "Provider switch from Tracks panel",
      providerId: selection.providerId,
      titleId: title.id,
      season: episode.season,
      episode: episode.episode,
      context: {
        section: picked.section,
        fromProviderId: currentProviderId,
        toProviderId: selection.providerId,
        reason: context.reason,
      },
    });
    return { kind: "provider-switch", providerId: selection.providerId };
  }

  if (picked.section === "audio" && selection?.audioMode) {
    const state = container.stateManager.getState();
    container.stateManager.dispatch({
      type: "SET_SESSION_TRACK_PREFERENCES",
      preferences: { audio: selection.audioMode },
    });
    await invalidateTitlePlaybackCaches({
      cacheStore: container.cacheStore,
      sourceInventory: container.sourceInventory,
      providerId: currentProviderId,
      providerManifest: container.providerRegistry.getManifest(currentProviderId),
      title,
      mode: state.mode,
      config: container.config.getRaw(),
      overrides: container.stateManager.getState().playbackTrackPreferences,
      episodes: [episode],
      cancelReason: "audio-mode-switch",
    });
    container.diagnosticsService.record({
      category: "playback",
      operation: "playback.track-switch",
      message: "Audio mode switch from Tracks panel",
      providerId: currentProviderId,
      titleId: title.id,
      season: episode.season,
      episode: episode.episode,
      context: {
        section: picked.section,
        audioMode: selection.audioMode,
        reason: context.reason,
      },
    });
    return { kind: "audio-mode-switch", audioMode: selection.audioMode };
  }

  if (picked.section === "subtitle") {
    return resolveSubtitleTrackPick(picked, context);
  }

  if (selection?.crossProviderSource) {
    const { providerId, sourceId } = selection.crossProviderSource;
    await applyUserProviderSwitch({
      container,
      fromProviderId: currentProviderId,
      toProviderId: providerId,
      title,
      episode,
      mode: container.stateManager.getState().mode,
    });
    container.diagnosticsService.record({
      category: "playback",
      operation: "playback.track-switch",
      message: "Cross-provider source switch from Tracks panel",
      providerId,
      titleId: title.id,
      season: episode.season,
      episode: episode.episode,
      context: {
        section: picked.section,
        fromProviderId: currentProviderId,
        toProviderId: providerId,
        sourceId,
        reason: context.reason,
      },
    });
    return { kind: "cross-provider-source", providerId, sourceId };
  }

  if (!selection) {
    return { kind: "noop" };
  }

  // The panel rows were built from an inventory snapshot; a re-resolve or
  // provider switch between render and pick leaves ids that no longer exist.
  // Applying blindly keeps playing the old stream while reporting success, so
  // validate against the cached inventory and say so instead.
  if (selection.streamId ?? selection.sourceId) {
    const stale = await staleTrackSelectionReason(selection, context);
    if (stale) return { kind: "stale-pick", section: picked.section, reason: stale };
  }

  if (picked.section === "quality" && selection.streamId) {
    const stream = container.stateManager.getState().stream;
    const candidate = stream?.providerResolveResult?.streams.find(
      (row) => row.id === selection.streamId,
    );
    if (candidate?.qualityLabel)
      container.stateManager.dispatch({
        type: "SET_SESSION_TRACK_PREFERENCES",
        preferences: { quality: candidate.qualityLabel },
      });
  }
  if (picked.section === "audio" && selection.streamId) {
    const streamId = selection.streamId;
    const stream = container.stateManager.getState().stream;
    const candidate = stream?.providerResolveResult?.streams.find((row) => row.id === streamId);
    const option = buildStreamInventoryView(stream)?.languageOptions.find(
      (row) => row.role === "audio" && row.streamIds.includes(streamId),
    );
    const audio = audioPreferenceFromStreamCandidate(candidate, option?.language);
    if (audio) {
      container.stateManager.dispatch({
        type: "SET_SESSION_TRACK_PREFERENCES",
        preferences: { audio },
      });
    }
  }
  return {
    kind: "stream-selection",
    section: picked.section,
    selection,
  };
}

/**
 * Null when the pick still names a stream or declared source in the cached
 * inventory, otherwise a human-readable reason. A missing cache row is not
 * staleness — without inventory there is nothing to contradict the pick, and
 * the apply path re-resolves from the provider. Deferred sources may have no
 * streams yet; their declaration is enough to request resolution, while an
 * exact stream pick must still exist in the stream inventory.
 */
async function staleTrackSelectionReason(
  selection: StreamSelectionIntent,
  context: TracksPanelPickContext,
): Promise<string | null> {
  const { container, title, episode, currentProviderId } = context;
  const mode = container.stateManager.getState().mode;
  const cached = await container.sourceInventory
    .get(
      buildSourceInventoryCacheInput(
        currentProviderId,
        title,
        episode,
        mode,
        container.config.getRaw(),
        container.stateManager.getState().playbackTrackPreferences,
      ),
    )
    .catch(() => null);
  return matchTrackSelectionAgainstInventory(selection, cached);
}

/**
 * Subtitle rows don't map to a stream-selection intent: external tracks and
 * "off" switch live in the running player, while stream-embedded tracks are
 * really a stream switch wearing a subtitle label. Resolve the picked value
 * against the current inventory view — a pick rendered from a snapshot that has
 * since been replaced reports stale rather than touching the player.
 */
async function resolveSubtitleTrackPick(
  picked: DecodedTrackSelection,
  context: TracksPanelPickContext,
): Promise<TracksPanelPickResult> {
  const { container } = context;
  const before = container.stateManager.getState();
  const stream = before.stream;
  const player = container.playerControl.getActive();
  if (picked.value === "subtitle:search" && stream) {
    const note = (message: string) =>
      container.stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", note: message });
    if (!player || !container.connectivity.isOnline()) {
      note(
        !player
          ? "Start playback to find subtitles."
          : "Connect to the internet to find subtitles.",
      );
      return { kind: "noop" };
    }
    const { title, episode } = context;
    const currentPlayback = () => {
      const now = container.stateManager.getState();
      return (
        now.stream?.url === stream.url &&
        now.stream.timestamp === stream.timestamp &&
        now.playbackGeneration === before.playbackGeneration &&
        now.currentTitle === before.currentTitle &&
        now.currentEpisode === before.currentEpisode &&
        container.playerControl.getActive() === player
      );
    };
    const language = await chooseSearchLanguage(
      container,
      playbackSubtitlePreference({
        mode: before.mode,
        title,
        config: container.config,
        overrides: before.playbackTrackPreferences,
      }),
    );
    if (!language || !currentPlayback()) return { kind: "noop" };
    note("Looking for subtitles…");
    const found = await searchPlaybackSubtitles(container, {
      mode: before.mode,
      title,
      episode,
      stream,
      language,
      manual: true,
      signal: AbortSignal.timeout(7000),
    });
    const current = container.stateManager.getState();
    if (!current.stream || !currentPlayback()) return { kind: "noop" };
    if (!found.selected) {
      note(found.message ?? "Subtitle search is unavailable. Try again later.");
      return { kind: "noop" };
    }
    container.stateManager.dispatch({
      type: "SET_STREAM",
      stream: {
        ...current.stream,
        subtitleList: mergeSubtitleTracks(current.stream.subtitleList, found.list),
      },
    });
    const applied = await resolveSubtitleTrackPick({ ...picked, value: found.selected }, context);
    if (applied.kind === "subtitle-switch" && applied.applied && currentPlayback()) {
      await offerAutomaticSearch(container, title, before.mode, language);
    }
    return applied;
  }
  const view = buildStreamInventoryView(stream);
  const external = stream?.subtitleList?.find((track) => track.url === picked.value);
  const option =
    view?.subtitleOptions.find(
      (candidate) => (candidate.subtitleUrl ?? candidate.id) === picked.value,
    ) ??
    (external
      ? {
          id: "subtitle:external",
          label: external.display ?? external.language ?? "Subtitles",
          language: external.language,
          subtitleUrl: external.url,
          delivery: "external" as const,
          restartRequired: false,
          streamIds: [],
        }
      : undefined) ??
    (picked.value === "subtitle:off" && stream?.playbackSubtitle
      ? {
          id: "subtitle:off",
          label: "Subtitles off",
          delivery: "off" as const,
          restartRequired: false,
          subtitleUrl: null,
          streamIds: [],
          language: undefined,
        }
      : undefined);
  if (!option) {
    return {
      kind: "stale-pick",
      section: "subtitle",
      reason: "That subtitle is gone. The list has changed, so pick again.",
    };
  }

  if (option.restartRequired) {
    const streamId = option.streamIds[0];
    if (!streamId) {
      return {
        kind: "stale-pick",
        section: "subtitle",
        reason: "That subtitle is gone. The list has changed, so pick again.",
      };
    }
    return {
      kind: "stream-selection",
      section: "subtitle",
      selection: streamSelectionFromStream(streamId),
    };
  }

  const applied = await container.playerControl.selectCurrentSubtitle(
    {
      subtitleUrl: option.subtitleUrl ?? null,
      subtitleTracks: stream ? collectSubtitleTracks(stream) : undefined,
    },
    context.reason,
  );
  // The player acknowledgement can arrive after navigation replaces the
  // stream. Reflect the accepted choice only on the stream we controlled.
  const after = container.stateManager.getState();
  const current = after.stream;
  if (
    applied &&
    stream &&
    current &&
    container.playerControl.getActive() === player &&
    after.playbackGeneration === before.playbackGeneration &&
    after.currentTitle === before.currentTitle &&
    after.currentEpisode === before.currentEpisode &&
    after.providerSwitchSeq === before.providerSwitchSeq &&
    current.url === stream.url &&
    current.timestamp === stream.timestamp &&
    current.providerResolveResult === stream.providerResolveResult
  ) {
    container.stateManager.dispatch({
      type: "SET_SESSION_TRACK_PREFERENCES",
      preferences: {
        subtitle: option.delivery === "off" ? "none" : (option.language ?? "interactive"),
      },
    });
    container.stateManager.dispatch({
      type: "SET_STREAM",
      stream: { ...current, subtitle: option.subtitleUrl ?? undefined },
    });
  }
  container.diagnosticsService.record({
    category: "playback",
    operation: "playback.track-switch",
    message: "Subtitle switch from Tracks panel",
    providerId: context.currentProviderId,
    titleId: context.title.id,
    season: context.episode.season,
    episode: context.episode.episode,
    context: {
      section: picked.section,
      optionId: option.id,
      applied,
      reason: context.reason,
    },
  });
  return { kind: "subtitle-switch", applied, label: option.label };
}

/**
 * Pure half of stale-pick detection, exported for tests: the fetch above is
 * the only impure step, and the decision must be unit-coverable without a
 * container stub.
 */
export function matchTrackSelectionAgainstInventory(
  selection: StreamSelectionIntent,
  inventory: {
    readonly streams?: readonly { readonly id: string; readonly sourceId?: string }[];
    readonly sources?: readonly { readonly id: string }[];
  } | null,
): string | null {
  if (!inventory) return null;
  if (
    selection.streamId &&
    Array.isArray(inventory.streams) &&
    !inventory.streams.some((candidate) => candidate.id === selection.streamId)
  ) {
    return "That stream is gone. The list has changed, so pick again.";
  }
  if (
    selection.sourceId &&
    (Array.isArray(inventory.streams) || Array.isArray(inventory.sources)) &&
    !(
      Array.isArray(inventory.streams) &&
      inventory.streams.some((candidate) => candidate.sourceId === selection.sourceId)
    ) &&
    !(
      Array.isArray(inventory.sources) &&
      inventory.sources.some((candidate) => candidate.id === selection.sourceId)
    )
  ) {
    return "That source is gone. The list has changed, so pick again.";
  }
  return null;
}
