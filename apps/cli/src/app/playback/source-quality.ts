import {
  formatLocalPlaybackSourceLine,
  isLocalPlaybackStream,
} from "@/app/playback/playback-source-ui";
import { formatPlaybackStreamRoute } from "@/app/playback/playback-startup-format";
import { formatLanguageBadge, formatSourceEvidence } from "@/app/playback/track-format";
import { markCurrentLabel } from "@/domain/current-label";
import { isSubtitlePreferenceDisabled } from "@/domain/media/media-preferences";
import {
  describeStreamCandidateMediaDetail,
  subtitlesForStreamCandidate,
} from "@/domain/media/media-track-model";
import {
  AUDIO_MODE_VALUE_PREFIX,
  QUALITY_AUTO_VALUE,
  decodeCrossProviderSourceValue,
  type TrackCapabilitySection,
} from "@/domain/playback/track-capabilities";
import { hardSubSatisfiesSubtitlePreference } from "@/domain/subtitle-policy";
import type { StreamInfo, SubtitleTrack } from "@/domain/types";
import { formatDynamicRangeBadge, isHdrDynamicRange } from "@/infra/player/mpv-hdr";
import { projectPlaybackSourceInventory } from "@/services/playback/PlaybackSourceInventoryProjection";
import type {
  PlaybackLanguageOptionView,
  PlaybackSourceGroupView,
  PlaybackSourceInventoryView,
} from "@/services/playback/PlaybackSourceInventoryView";
import { reselectResolveResultStream } from "@/services/providers/provider-result-adapter";
import {
  resolveYtdlFormatFromCandidate,
  resolveYoutubeYtdlRawOptions,
} from "@/services/providers/youtube-playback-options";
import type { HdrMode, PrePlayConfirmMode } from "@kunai/config";
import type { StreamCandidate, SubtitleCandidate } from "@kunai/types";

import { qualityLimitFor } from "./picked-quality";

function isPlayableStreamCandidate(stream: StreamCandidate): boolean {
  return typeof stream.url === "string" && stream.url.length > 0;
}

type SourceOption = {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
};

type QualityOption = {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
};

type StreamOption = {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
};

export type PlaybackControlSummary = {
  readonly hasInventory: boolean;
  readonly sourceCount: number;
  readonly streamCount: number;
  readonly qualityCount: number;
  readonly audioLanguages: readonly string[];
  readonly hardSubLanguages: readonly string[];
  readonly softSubtitleLanguages: readonly string[];
  readonly showSourceControl: boolean;
  readonly showQualityControl: boolean;
  readonly showMediaTrackControl: boolean;
  readonly summary: string;
  readonly detail?: string;
};

export type MediaTrackPickerOption = {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
};

export type MediaTrackPickerSelection =
  | { readonly kind: "stream"; readonly streamId: string }
  | { readonly kind: "audio"; readonly language: string; readonly streamId: string }
  | { readonly kind: "hardsub"; readonly language: string; readonly streamId: string }
  | { readonly kind: "subtitle"; readonly subtitleUrl: string }
  | { readonly kind: "subtitle-off" };

export type StreamSelectionIntent = {
  readonly automaticQuality?: boolean;
  readonly sourceId: string | null;
  readonly streamId: string | null;
  readonly providerId?: string;
  readonly audioMode?: "sub" | "dub";
  readonly crossProviderSource?: {
    readonly providerId: string;
    readonly sourceId: string;
  };
};

export function emptyStreamSelectionIntent(): StreamSelectionIntent {
  return { sourceId: null, streamId: null };
}

/**
 * Skip Wyzie / external subtitle services when provider hard-sub already satisfies
 * the configured subtitle preference and the user did not request soft subtitles.
 */
export function shouldSkipExternalSubtitleLookup(
  stream: StreamInfo | null,
  requestedSubLang: string,
): boolean {
  if (!stream) return true;
  if (requestedSubLang === "interactive" || requestedSubLang === "fzf") return false;
  if (isSubtitlePreferenceDisabled(requestedSubLang)) return true;
  return hardSubSatisfiesSubtitlePreference(stream, requestedSubLang);
}

export function streamSelectionFromSource(sourceId: string): StreamSelectionIntent {
  return { sourceId, streamId: null };
}

export function streamSelectionFromStream(streamId: string): StreamSelectionIntent {
  return { sourceId: null, streamId };
}

/**
 * Map a unified Tracks-panel selection to a restart intent. Source switches by
 * source id; quality/audio/hardsub all resolve to a concrete stream id (audio
 * and hardsub are carried by the stream that hosts them). Subtitles attach in
 * mpv and have no pre-play restart path, so they return null — the panel never
 * resolves a dead pick.
 */
export function streamSelectionFromTrackPick(picked: {
  readonly section: TrackCapabilitySection;
  readonly value: string;
}): StreamSelectionIntent | null {
  switch (picked.section) {
    case "provider":
      return { sourceId: null, streamId: null, providerId: picked.value };
    case "source": {
      const crossProvider = decodeCrossProviderSourceValue(picked.value);
      if (crossProvider) {
        return {
          sourceId: null,
          streamId: null,
          crossProviderSource: crossProvider,
        };
      }
      return streamSelectionFromSource(picked.value);
    }
    case "quality":
      if (picked.value === QUALITY_AUTO_VALUE)
        return { sourceId: null, streamId: null, automaticQuality: true };
      return streamSelectionFromStream(picked.value);
    case "hardsub":
      return streamSelectionFromStream(picked.value);
    case "audio":
      if (picked.value.startsWith(AUDIO_MODE_VALUE_PREFIX)) {
        const mode = picked.value.slice(AUDIO_MODE_VALUE_PREFIX.length);
        if (mode === "sub" || mode === "dub") {
          return { sourceId: null, streamId: null, audioMode: mode };
        }
      }
      return streamSelectionFromStream(picked.value);
    case "subtitle":
      return null;
  }
}

export function isCurrentStreamSelection(
  stream: StreamInfo | null,
  selection: StreamSelectionIntent,
): boolean {
  const result = stream?.providerResolveResult;
  if (!result) return false;
  const selectedStream = result.streams.find(
    (candidate) => candidate.id === result.selectedStreamId,
  );
  if (selection.providerId) return selection.providerId === result.providerId;
  if (selection.audioMode) {
    return selection.audioMode === selectedStream?.presentation;
  }
  if (selection.crossProviderSource) return false;
  if (selection.streamId) return selection.streamId === result.selectedStreamId;
  if (selection.sourceId) return selection.sourceId === selectedStream?.sourceId;
  return false;
}

export function buildStreamPickerOptions(stream: StreamInfo): readonly StreamOption[] {
  const result = stream.providerResolveResult;
  if (!result) return [];

  const sourcesById = new Map((result.sources ?? []).map((source) => [source.id, source]));

  const options = result.streams
    .filter((candidate) => isPlayableStreamCandidate(candidate))
    .map((candidate) => {
      const source = candidate.sourceId ? sourcesById.get(candidate.sourceId) : undefined;
      const sourceLabel = source?.label ?? source?.host ?? candidate.sourceId ?? result.providerId;
      const qualityLabel = candidate.qualityLabel ?? candidate.container ?? candidate.id;
      const drBadge = formatDynamicRangeBadge(candidate.dynamicRange);
      const displayQuality = drBadge ? `${qualityLabel} ${drBadge}` : qualityLabel;
      const selected = candidate.id === result.selectedStreamId;
      return {
        value: candidate.id,
        label: markCurrentLabel(`${sourceLabel}, ${displayQuality}`, selected),
        detail: describeStreamCandidateMediaDetail(candidate, result.subtitles),
        selected,
        rank: candidate.qualityRank ?? 0,
      };
    })
    .sort(
      (left, right) => Number(right.selected) - Number(left.selected) || right.rank - left.rank,
    );

  return options.map(({ selected: _selected, rank: _rank, ...option }) => option);
}

export function buildMediaTrackPickerOptions(
  stream: StreamInfo,
): readonly MediaTrackPickerOption[] {
  const streamOptions = buildStreamPickerOptions(stream).map((option) => ({
    value: `stream:${option.value}`,
    label: option.label,
    detail: option.detail,
  }));
  const languageOptions = buildLanguageTrackPickerOptions(stream);
  const subtitleOptions = buildSubtitleTrackPickerOptions(stream);
  const offOption =
    stream.subtitle && stream.subtitle.length > 0
      ? [
          {
            value: "subtitle:none",
            label: "Subtitles off",
            detail: "Disable the selected external subtitle track",
          },
        ]
      : [];

  return [...streamOptions, ...languageOptions, ...subtitleOptions, ...offOption];
}

export function decodeMediaTrackPickerSelection(value: string): MediaTrackPickerSelection | null {
  if (value.startsWith("stream:")) {
    const streamId = value.slice("stream:".length);
    return streamId ? { kind: "stream", streamId } : null;
  }
  const audio = decodeLanguageTrackSelection(value, "audio");
  if (audio) return audio;
  const hardsub = decodeLanguageTrackSelection(value, "hardsub");
  if (hardsub) return hardsub;
  if (value === "subtitle:none") return { kind: "subtitle-off" };
  if (value.startsWith("subtitle:")) {
    const encoded = value.slice("subtitle:".length);
    if (!encoded) return null;
    try {
      const subtitleUrl = decodeURIComponent(encoded);
      return subtitleUrl ? { kind: "subtitle", subtitleUrl } : null;
    } catch {
      return null;
    }
  }
  return null;
}

function decodeLanguageTrackSelection(
  value: string,
  kind: "audio" | "hardsub",
): Extract<MediaTrackPickerSelection, { kind: "audio" | "hardsub" }> | null {
  const prefix = `${kind}:`;
  if (!value.startsWith(prefix)) return null;
  const rest = value.slice(prefix.length);
  const separator = rest.indexOf(":");
  if (separator <= 0 || separator === rest.length - 1) return null;
  try {
    const language = decodeURIComponent(rest.slice(0, separator));
    const streamId = decodeURIComponent(rest.slice(separator + 1));
    if (!language || !streamId) return null;
    return { kind, language, streamId };
  } catch {
    return null;
  }
}

/**
 * The normalized inventory view for the current stream, or null when nothing is
 * resolved yet. Single source the unified Tracks panel renders from.
 */
export function buildStreamInventoryView(
  stream: StreamInfo | null,
): PlaybackSourceInventoryView | null {
  const result = stream?.providerResolveResult;
  if (!result) return null;
  return projectPlaybackSourceInventory(result, {
    selectedSubtitleUrl: stream?.subtitle,
    attachedSubtitles: stream?.subtitleList,
  });
}

export function buildSourcePickerOptions(stream: StreamInfo): readonly SourceOption[] {
  const result = stream.providerResolveResult;
  if (!result) return [];

  const projection = projectPlaybackSourceInventory(result);
  return projection.sourceGroups.map((group) => ({
    value: group.id,
    label: markCurrentLabel(group.label, group.state === "selected"),
    detail: describeProjectedSourceDetail(group, result),
  }));
}

export function buildQualityPickerOptions(stream: StreamInfo): readonly QualityOption[] {
  const result = stream.providerResolveResult;
  if (!result) return [];

  const projection = projectPlaybackSourceInventory(result);
  // A YouTube format is shared by extractor-client lanes. The projection orders
  // its candidates with the current connection first, retaining an exact stream
  // id for the existing selection path and preserving other lanes for recovery.
  const streamsById = new Map(result.streams.map((candidate) => [candidate.id, candidate]));
  const candidates =
    result.providerId === "youtube"
      ? projection.qualityOptions.flatMap((option) => {
          const candidate = option.streamIds
            .map((id) => streamsById.get(id))
            .find((entry) => entry && isPlayableStreamCandidate(entry));
          return candidate ? [candidate] : [];
        })
      : result.streams;
  return candidates
    .filter((candidate) => isPlayableStreamCandidate(candidate))
    .map((candidate) => {
      const option = projection.qualityOptions.find((qualityOption) =>
        qualityOption.streamIds.includes(candidate.id),
      );
      const label = candidate.qualityLabel ?? candidate.container ?? candidate.id;
      return {
        value: candidate.id,
        label: markCurrentLabel(label, candidate.id === result.selectedStreamId),
        detail: [
          describeStreamCandidateMediaDetail(candidate, result.subtitles),
          ...(option?.hints ?? []),
        ]
          .filter(Boolean)
          .join(", "),
        rank: option?.qualityRank ?? candidate.qualityRank ?? 0,
      };
    })
    .sort((left, right) => right.rank - left.rank)
    .map(({ rank: _rank, ...option }) => option);
}

/**
 * Pre-play Tracks-sheet policy, read once per launched session.
 *
 * `"always"` means "whenever there is an inventory" — a local file or a bare
 * direct stream has nothing to confirm, so the sheet would only ever say "no
 * choices" and that is worse than no prompt. `"when-choices"` requires at
 * least one control to actually be switchable: more than one real source, more
 * than one playable stream/quality, or any audio/hardsub/soft-sub choice.
 */
export function shouldOfferPrePlayConfirm(
  mode: PrePlayConfirmMode,
  control: Pick<
    PlaybackControlSummary,
    | "hasInventory"
    | "sourceCount"
    | "showSourceControl"
    | "showQualityControl"
    | "showMediaTrackControl"
  >,
): boolean {
  if (mode === "off" || !control.hasInventory) return false;
  if (mode === "always") return true;
  return (
    (control.showSourceControl && control.sourceCount > 1) ||
    control.showQualityControl ||
    control.showMediaTrackControl
  );
}

export function buildPlaybackControlSummary(stream: StreamInfo | null): PlaybackControlSummary {
  if (stream && isLocalPlaybackStream(stream)) {
    const detail = stream.subtitle ? "subtitles attached" : undefined;
    return {
      hasInventory: false,
      sourceCount: 0,
      streamCount: 1,
      qualityCount: 0,
      audioLanguages: [],
      hardSubLanguages: [],
      softSubtitleLanguages: [],
      showSourceControl: false,
      showQualityControl: false,
      showMediaTrackControl: Boolean(stream.subtitle),
      summary: "↓ offline",
      detail,
    };
  }

  const result = stream?.providerResolveResult;
  if (!stream || !result) {
    return {
      hasInventory: false,
      sourceCount: 0,
      streamCount: 0,
      qualityCount: 0,
      audioLanguages: [],
      hardSubLanguages: [],
      softSubtitleLanguages: [],
      showSourceControl: false,
      showQualityControl: false,
      showMediaTrackControl: false,
      summary: "direct stream",
    };
  }

  const projection = projectPlaybackSourceInventory(result, {
    selectedSubtitleUrl: stream.subtitle,
  });
  const playableStreams = result.streams.filter((candidate) =>
    isPlayableStreamCandidate(candidate),
  );
  const qualityLabels = uniqueStrings(
    playableStreams.map((candidate) => candidate.qualityLabel ?? candidate.container),
  );
  const audioLanguages = uniqueStrings(
    playableStreams.flatMap((candidate) => candidate.audioLanguages ?? []),
  );
  const hardSubLanguages = uniqueStrings(
    playableStreams.map((candidate) => candidate.hardSubLanguage),
  );
  const softSubtitleLanguages = uniqueStrings(
    collectSubtitleTracks(stream).map((subtitle) => subtitle.language),
  );
  const sourceCount = projection.sourceGroups.filter((group) => group.candidateCount > 0).length;
  const sourceChoiceCount = projection.sourceGroups.length;
  const languageChoiceCount =
    audioLanguages.length + hardSubLanguages.length + softSubtitleLanguages.length;

  const detail = [
    sourceCount > 0 ? `${sourceCount} source${sourceCount === 1 ? "" : "s"}` : null,
    qualityLabels.length > 0 ? `quality ${formatList(qualityLabels)}` : null,
    audioLanguages.length > 0 ? `audio ${formatList(audioLanguages)}` : null,
    hardSubLanguages.length > 0 ? `hardsub ${formatList(hardSubLanguages)}` : null,
    softSubtitleLanguages.length > 0 ? `soft subs ${formatList(softSubtitleLanguages)}` : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(", ");

  return {
    hasInventory: true,
    sourceCount,
    streamCount: playableStreams.length,
    qualityCount: qualityLabels.length,
    audioLanguages,
    hardSubLanguages,
    softSubtitleLanguages,
    showSourceControl: sourceChoiceCount > 0,
    showQualityControl:
      result.providerId === "youtube"
        ? buildQualityPickerOptions(stream).length > 1
        : qualityLabels.length > 1 || playableStreams.length > 1,
    showMediaTrackControl:
      languageChoiceCount > 1 || softSubtitleLanguages.length > 0 || Boolean(stream.subtitle),
    summary: result.providerId,
    detail: detail || undefined,
  };
}

/** The source name for normal playback; full routing evidence belongs in diagnostics. */
export function formatPlaybackSourceLine(stream: StreamInfo | null): string | null {
  if (stream && isLocalPlaybackStream(stream)) {
    return formatLocalPlaybackSourceLine(stream);
  }

  const result = stream?.providerResolveResult;
  if (!result) return formatPlaybackStreamRoute(stream ?? ({} as StreamInfo));

  const projection = projectPlaybackSourceInventory(result, {
    selectedSubtitleUrl: stream.subtitle,
  });
  const sourceName =
    projection.sourceGroups.find((group) => group.state === "selected")?.label ??
    projection.sourceGroups[0]?.label ??
    result.sources?.find((source) => source.status === "selected")?.label;

  return sourceName ?? result.providerId;
}

function hdrPreferenceScore(candidate: StreamCandidate, hdrMode: HdrMode | undefined): number {
  const isHdr = isHdrDynamicRange(candidate.dynamicRange);
  if (hdrMode === "sdr-only") return isHdr ? 0 : 1;
  if (hdrMode === "passthrough") return isHdr ? 1 : 0;
  return 0;
}

/** Applies the pick, and says how good a rung of an adaptive playlist it may open. */
export function applyPreferredStreamSelection(
  ...input: Parameters<typeof selectPreferredStream>
): StreamInfo {
  const [, selection, qualityPreference] = input;
  const stream = selectPreferredStream(...input);
  const qualityLimit = qualityLimitFor(stream, selection.streamId, qualityPreference);
  return stream.qualityLimit === qualityLimit ? stream : { ...stream, qualityLimit };
}

function selectPreferredStream(
  stream: StreamInfo,
  selection: StreamSelectionIntent,
  qualityPreference?: string,
  subtitlePreference?: string,
  hdrMode?: HdrMode,
): StreamInfo {
  const result = stream.providerResolveResult;
  if (!result || result.streams.length === 0) return stream;

  let selected =
    (selection.streamId
      ? result.streams.find((candidate) => candidate.id === selection.streamId)
      : null) ?? null;

  if (!selected && selection.sourceId) {
    const candidates = [...result.streams]
      .filter((candidate) => candidate.sourceId === selection.sourceId && candidate.url)
      .sort(
        (left, right) =>
          (right.qualityRank ?? 0) - (left.qualityRank ?? 0) ||
          hdrPreferenceScore(right, hdrMode) - hdrPreferenceScore(left, hdrMode),
      );
    const preference = qualityPreference?.trim().toLowerCase();
    const automatic = !preference || ["auto", "best", "max"].includes(preference);
    const ceiling = preference === "4k" ? 2160 : Number.parseInt(preference ?? "", 10);
    const current = result.streams.find((candidate) => candidate.id === result.selectedStreamId);
    const sameYoutubeFormat =
      result.providerId === "youtube" && !selection.automaticQuality && current?.variantId
        ? candidates.find((candidate) => candidate.variantId === current.variantId)
        : undefined;
    selected =
      sameYoutubeFormat ??
      (!automatic
        ? candidates.find(
            (candidate) =>
              candidate.qualityLabel?.toLowerCase() === preference ||
              (Number.isFinite(ceiling) && (candidate.qualityRank ?? Infinity) <= ceiling),
          )
        : undefined) ??
      candidates[0] ??
      null;
  }

  if (selected && !selected.url) {
    // The pinned stream is dead (re-resolve dropped its URL, or the group row
    // pointed at the first of several same-label streams and that one died).
    // Fail over to a same-group sibling with a URL before giving up: same
    // source, same quality label, best rank first. Only then is the pick
    // genuinely unplayable.
    const label = selected.qualityLabel ?? null;
    selected =
      [...result.streams]
        .filter(
          (candidate) =>
            candidate.id !== selected?.id &&
            candidate.sourceId === selected?.sourceId &&
            (candidate.qualityLabel ?? null) === label &&
            candidate.url,
        )
        .sort((left, right) => (right.qualityRank ?? 0) - (left.qualityRank ?? 0))[0] ?? selected;
  }

  if (!selected?.url) return stream;
  if (
    selected.id === result.selectedStreamId &&
    selected.url === stream.url &&
    sameHeaderSet(selected.headers, stream.headers)
  ) {
    return stream;
  }

  const selectedSubtitleUrls = new Set(
    subtitlesForStreamCandidate(selected, result.subtitles).map((subtitle) => subtitle.url),
  );
  const currentProviderSubtitle = stream.subtitle
    ? result.subtitles.find((subtitle) => subtitle.url === stream.subtitle)
    : undefined;
  const keepCurrentSubtitle =
    !stream.subtitle || !currentProviderSubtitle || selectedSubtitleUrls.has(stream.subtitle);

  const selectedAudioOnly =
    selected.metadata && "audioOnly" in selected.metadata && selected.metadata.audioOnly === true;

  return {
    ...stream,
    playbackSubtitle: undefined,
    url: selected.url,
    headers: selected.headers ?? {},
    audioLanguages: selected.audioLanguages ? [...selected.audioLanguages] : undefined,
    hardSubLanguage: selected.hardSubLanguage,
    requiresYtdl: selected.requiresYtdl,
    audioOnly: selectedAudioOnly || undefined,
    ytdlFormat: selected.requiresYtdl ? resolveYtdlFormatFromCandidate(selected) : undefined,
    ytdlRawOptions: selected.requiresYtdl
      ? resolveYoutubeYtdlRawOptions(selected, subtitlePreference)
      : undefined,
    subtitle: keepCurrentSubtitle ? stream.subtitle : undefined,
    subtitleSource: keepCurrentSubtitle ? stream.subtitleSource : "none",
    // The gate attested the previous selection's URL and headers. A changed
    // pick was never probed, so the attestation must not travel with it.
    providerResolveResult: reselectResolveResultStream(result, selected.id),
  };
}

/** Header names are case-insensitive on the wire, so compare them normalized. */
function sameHeaderSet(
  left: Record<string, string> | undefined,
  right: Record<string, string> | undefined,
): boolean {
  const entries = (headers: Record<string, string> | undefined) =>
    Object.entries(headers ?? {})
      .map(([name, value]) => [name.toLowerCase(), value] as const)
      .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0));
  return JSON.stringify(entries(left)) === JSON.stringify(entries(right));
}

function describeSourceDetail(
  parts: readonly unknown[],
  streams: readonly StreamCandidate[],
  subtitles: readonly SubtitleCandidate[],
): string {
  return [
    ...parts.filter((part): part is string => typeof part === "string" && part.length > 0),
    describeQualities(streams),
    describeLanguages(
      "audio",
      streams.flatMap((candidate) => candidate.audioLanguages ?? []),
    ),
    describeLanguages(
      "hardsub",
      streams.map((candidate) => candidate.hardSubLanguage),
    ),
    describeLanguages(
      "soft subs",
      subtitles.map((subtitle) => subtitle.language),
    ),
  ]
    .filter(Boolean)
    .join(", ");
}

function describeQualities(streams: readonly StreamCandidate[]): string | null {
  const qualities = uniqueStrings(streams.map((candidate) => candidate.qualityLabel));
  if (qualities.length === 0) return null;
  return `quality ${qualities.slice(0, 3).join("/")}${qualities.length > 3 ? "+" : ""}`;
}

function describeLanguages(label: string, values: readonly (string | undefined)[]): string | null {
  const languages = uniqueStrings(values);
  if (languages.length === 0) return null;
  return `${label} ${languages.slice(0, 3).join("/")}${languages.length > 3 ? "+" : ""}`;
}

function buildSubtitleTrackPickerOptions(stream: StreamInfo): readonly MediaTrackPickerOption[] {
  const projection = stream.providerResolveResult
    ? projectPlaybackSourceInventory(stream.providerResolveResult, {
        selectedSubtitleUrl: stream.subtitle,
      })
    : null;
  const tracks = collectSubtitleTracks(stream);
  const seen = new Set<string>();
  const options: MediaTrackPickerOption[] = [];

  for (const track of tracks) {
    if (!track.url || seen.has(track.url)) continue;
    seen.add(track.url);
    const current = stream.subtitle === track.url;
    const subtitleBadge = track.language
      ? formatLanguageBadge({ language: track.language, role: "subtitle" })
      : "Subtitle";
    const source = track.sourceName ?? track.sourceKind ?? stream.subtitleSource;
    options.push({
      value: `subtitle:${encodeURIComponent(track.url)}`,
      label: markCurrentLabel(subtitleBadge, current),
      detail:
        [track.display, track.release, formatSourceEvidence({ nativeLabel: source ?? undefined })]
          .filter(Boolean)
          .join(", ") || undefined,
    });
  }

  for (const option of projection?.subtitleOptions ?? []) {
    if (option.delivery !== "external" || !option.subtitleUrl || seen.has(option.subtitleUrl)) {
      continue;
    }
    seen.add(option.subtitleUrl);
    const subtitleBadge = option.language
      ? formatLanguageBadge({ language: option.language, role: "subtitle" })
      : "Subtitle";
    options.push({
      value: `subtitle:${encodeURIComponent(option.subtitleUrl)}`,
      label: markCurrentLabel(subtitleBadge, option.state === "selected"),
      detail:
        [option.label, formatSourceEvidence({ nativeLabel: option.nativeLabels.join(", ") })]
          .filter(Boolean)
          .join(", ") || undefined,
    });
  }

  return options;
}

function buildLanguageTrackPickerOptions(stream: StreamInfo): readonly MediaTrackPickerOption[] {
  const result = stream.providerResolveResult;
  if (!result) return [];

  const projection = projectPlaybackSourceInventory(result);
  return projection.languageOptions
    .filter((option) => option.role === "audio" || option.role === "hardsub")
    .sort((left, right) => mediaTrackRoleRank(left.role) - mediaTrackRoleRank(right.role))
    .flatMap((option) => buildLanguageTrackOptionFromProjection(option, result));
}

function buildLanguageTrackOptionFromProjection(
  option: PlaybackLanguageOptionView,
  result: NonNullable<StreamInfo["providerResolveResult"]>,
): readonly MediaTrackPickerOption[] {
  const streamIdSet = new Set(option.streamIds);
  const candidate = result.streams.find((streamCandidate) => streamIdSet.has(streamCandidate.id));
  if (!candidate?.url || !option.language) return [];
  const sourceLabel = describeProjectedSourceLabel(candidate, result);
  const quality = candidate.qualityLabel ?? candidate.container ?? candidate.id;
  // Language badge comes only from the normalized ISO code via the typed seam;
  // the native source label stays as dim evidence in the detail line.
  const languageBadge = formatLanguageBadge({ language: option.language, role: option.role });
  return [
    {
      value: `${option.role}:${encodeURIComponent(option.language)}:${encodeURIComponent(
        candidate.id,
      )}`,
      label: markCurrentLabel(languageBadge, option.state === "selected"),
      detail: [
        "Switches to cached stream inventory",
        formatSourceEvidence({ nativeLabel: sourceLabel }),
        quality,
      ]
        .filter(Boolean)
        .join(", "),
    },
  ];
}

function describeProjectedSourceLabel(
  candidate: StreamCandidate,
  result: NonNullable<StreamInfo["providerResolveResult"]>,
): string {
  const projection = projectPlaybackSourceInventory(result);
  const group = projection.sourceGroups.find((sourceGroup) =>
    candidate.sourceId ? sourceGroup.sourceIds.includes(candidate.sourceId) : false,
  );
  if (group) return group.label;
  const sourcesById = new Map((result.sources ?? []).map((source) => [source.id, source]));
  const source = candidate.sourceId ? sourcesById.get(candidate.sourceId) : undefined;
  return source?.label ?? source?.host ?? candidate.sourceId ?? result.providerId;
}

export function collectSubtitleTracks(stream: StreamInfo): readonly SubtitleTrack[] {
  const fromStream = stream.subtitleList ?? [];
  const fromProvider =
    stream.providerResolveResult?.subtitles.map((subtitle) => ({
      url: subtitle.url,
      language: subtitle.language,
      display: subtitle.label,
      sourceName: subtitle.providerId,
      sourceKind: "external" as const,
    })) ?? [];
  return [...fromStream, ...fromProvider];
}

function uniqueStrings(values: readonly (string | undefined)[]): readonly string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

function formatList(values: readonly string[]): string {
  return `${values.slice(0, 3).join("/")}${values.length > 3 ? "+" : ""}`;
}

function describeProjectedSourceDetail(
  group: PlaybackSourceGroupView,
  result: NonNullable<StreamInfo["providerResolveResult"]>,
): string {
  const sourceIdSet = new Set(group.sourceIds);
  return describeSourceDetail(
    [...group.hints, group.disabledReason, group.nativeLabels.join("/")],
    result.streams.filter((candidate) =>
      candidate.sourceId ? sourceIdSet.has(candidate.sourceId) : false,
    ),
    result.subtitles.filter((subtitle) =>
      subtitle.sourceId ? sourceIdSet.has(subtitle.sourceId) : false,
    ),
  );
}

function mediaTrackRoleRank(role: PlaybackLanguageOptionView["role"]): number {
  return role === "audio" ? 0 : 1;
}
