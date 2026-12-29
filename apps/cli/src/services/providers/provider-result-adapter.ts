import { filterStreamsByAudioPreference } from "@/domain/media/audio-track-preference";
import type { StreamInfo, SubtitleTrack } from "@/domain/types";
import { selectAutomaticSubtitle } from "@/subtitle";
import {
  looksLikeHiSubtitle,
  normalizeIsoLanguageCode,
  subtitleLanguageDisplayName,
} from "@kunai/providers";
import type { ProviderResolveResult, SubtitleCandidate } from "@kunai/types";

import { extractDirectMediaFromCandidate } from "./direct-media-extract";
import {
  resolveYtdlFormatFromCandidate,
  resolveYoutubeYtdlRawOptions,
} from "./youtube-playback-options";

export interface ProviderResultAdapterInput {
  readonly result: ProviderResolveResult;
  readonly title: string;
  readonly subtitlePreference: string;
  readonly audioPreference?: string;
  readonly selectedSourceId?: string;
  readonly selectedStreamId?: string;
  readonly blockedStreamUrls?: readonly string[];
}

/**
 * Point a resolve result at another stream from its own inventory.
 *
 * `streamReachabilityVerified` vouches for the stream the provider selected and
 * probed, not for its siblings. Carrying it onto a re-selected stream lets the
 * playback preflight skip a URL no code has fetched, so it is cleared whenever
 * the selection moves.
 */
export function reselectResolveResultStream(
  result: ProviderResolveResult,
  streamId: string,
): ProviderResolveResult {
  if (streamId === result.selectedStreamId) return result;
  return { ...result, selectedStreamId: streamId, streamReachabilityVerified: false };
}

export function providerResolveResultToStreamInfo(
  input: ProviderResultAdapterInput,
): StreamInfo | null {
  const { result, title, subtitlePreference } = input;

  if (!result.streams.length) {
    return null;
  }

  const selected = selectPreferredStream(result, {
    audioPreference: input.audioPreference,
    selectedSourceId: input.selectedSourceId,
    selectedStreamId: input.selectedStreamId,
    blockedStreamUrls: input.blockedStreamUrls,
  });
  if (!selected) {
    return null;
  }
  const playableUrl = selected.url ?? selected.deferredLocator;
  if (!playableUrl) {
    return null;
  }
  const effectiveResult = reselectResolveResultStream(result, selected.id);

  const subtitleList = result.subtitles.map(subtitleCandidateToTrack);
  const pickedSubtitle =
    subtitlePreference === "none"
      ? null
      : // SAFETY: subtitleCandidateToTrack produces tracks carrying the fields
        // selectAutomaticSubtitle reads (url, language).
        selectAutomaticSubtitle(subtitleList as never, subtitlePreference);

  const subtitleSource = resolveSubtitleSource(result.subtitles, subtitleList);
  const liveMetadata = selected.metadata as
    | { readonly isLive?: boolean; readonly liveStatus?: string; readonly audioOnly?: boolean }
    | undefined;

  return {
    url: playableUrl,
    deferredLocator: selected.deferredLocator,
    headers: selected.headers ?? {},
    audioLanguages: selected.audioLanguages ? [...selected.audioLanguages] : undefined,
    hardSubLanguage: selected.hardSubLanguage,
    requiresYtdl: selected.requiresYtdl,
    ytdlFormat: selected.requiresYtdl ? resolveYtdlFormatFromCandidate(selected) : undefined,
    ytdlRawOptions: selected.requiresYtdl
      ? resolveYoutubeYtdlRawOptions(selected, subtitlePreference)
      : undefined,
    // Read both: a provider that reports only `liveStatus` would otherwise resolve
    // to `isLive: false`, which re-enables resume seeks and drops the live demuxer
    // profile on a stream that is genuinely broadcasting.
    isLive: liveMetadata?.isLive === true || liveMetadata?.liveStatus === "live",
    liveStatus: liveMetadata?.liveStatus,
    ...(liveMetadata?.audioOnly === true ? { audioOnly: true } : undefined),
    directMedia: extractDirectMediaFromCandidate(selected),
    subtitle: pickedSubtitle?.url,
    subtitleList,
    subtitleSource,
    subtitleEvidence: {
      directSubtitleObserved: subtitleList.length > 0,
      wyzieSearchObserved: false,
      reason: subtitleList.length > 0 ? "provider-default" : "not-observed",
    },
    title,
    timestamp: Date.now(),
    providerResolveResult: effectiveResult,
  };
}

function selectPreferredStream(
  result: ProviderResolveResult,
  selection: {
    readonly audioPreference?: string;
    readonly selectedSourceId?: string;
    readonly selectedStreamId?: string;
    readonly blockedStreamUrls?: readonly string[];
  },
) {
  const blockedUrls = new Set(selection.blockedStreamUrls ?? []);
  const streams = result.streams.filter((stream) => {
    const playableUrl = stream.url ?? stream.deferredLocator;
    return !playableUrl || !blockedUrls.has(playableUrl);
  });

  const exact = selection.selectedStreamId
    ? streams.find((stream) => stream.id === selection.selectedStreamId)
    : undefined;
  if (exact) return exact;

  const fromSource = selection.selectedSourceId
    ? [
        ...filterStreamsByAudioPreference(
          streams.filter((stream) => stream.sourceId === selection.selectedSourceId),
          selection.audioPreference,
        ),
      ].sort((left, right) => (right.qualityRank ?? 0) - (left.qualityRank ?? 0))[0]
    : undefined;
  if (fromSource) return fromSource;

  const audioPool = filterStreamsByAudioPreference(streams, selection.audioPreference);
  return (
    audioPool.find((stream) => stream.id === result.selectedStreamId) ??
    audioPool[0] ??
    streams.find((stream) => stream.id === result.selectedStreamId) ??
    streams[0]
  );
}

export function subtitleCandidateToTrack(candidate: SubtitleCandidate): SubtitleTrack {
  const normalizedLang = normalizeIsoLanguageCode(candidate.language);
  const displayName = normalizedLang
    ? subtitleLanguageDisplayName(normalizedLang)
    : candidate.label;

  return {
    url: candidate.url,
    display: displayName ?? candidate.label,
    language: normalizedLang,
    release: candidate.syncEvidence,
    sourceKind: candidate.source === "provider" ? "external" : "embedded",
    sourceName: candidate.source,
    isHearingImpaired: looksLikeHiSubtitle(
      candidate.label,
      candidate.syncEvidence,
      candidate.language,
    ),
  };
}

function resolveSubtitleSource(
  candidates: readonly SubtitleCandidate[],
  tracks: readonly SubtitleTrack[],
): "direct" | "wyzie" | "provider" | "none" {
  if (tracks.length === 0) return "none";
  const hasEmbedded = candidates.some((c) => c.source === "embedded");
  return hasEmbedded ? "direct" : "provider";
}
