import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";

export type MovySourceRow = {
  readonly url?: string;
  readonly quality?: string;
  readonly type?: string;
  readonly server?: string;
};

/** Language names appear in the `quality` field on multi-audio lanes. */
const LANE_AUDIO_LABELS = {
  hindi: "hi",
  english: "en",
  tamil: "ta",
  telugu: "te",
  spanish: "es",
  french: "fr",
  german: "de",
  japanese: "ja",
};

export function movySourceProtocol(source: MovySourceRow): "hls" | "dash" | "mp4" {
  const type = source.type?.toLowerCase();
  const url = source.url?.toLowerCase() ?? "";
  if (type === "dash" || /\.mpd(?:[?#]|$)/.test(url)) return "dash";
  if (type === "hls" || /\.m3u8(?:[?#]|$)/.test(url) || url.includes("type=hls")) return "hls";
  return "mp4";
}

export function movyLaneAudioLanguage(quality: string | undefined): string | undefined {
  if (!quality) return undefined;
  const normalized = normalizeIsoLanguageCode(quality.trim().toLowerCase());
  if (normalized) return normalized;
  // SAFETY: the label comes from provider JSON; an unmapped key indexes to
  // undefined at runtime, which is the documented "no audio language" answer.
  const label = quality.trim().toLowerCase() as keyof typeof LANE_AUDIO_LABELS;
  return LANE_AUDIO_LABELS[label];
}
