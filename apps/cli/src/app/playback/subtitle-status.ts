import { hardSubInventory, selectedHardSubLanguage } from "@/domain/subtitle-policy";
import { sanitizeTerminalText, truncateLine } from "@/domain/text-display";
import type { StreamInfo } from "@/domain/types";
import { buildYoutubeSubtitlePreferencePlan, isYoutubeWatchUrl } from "@kunai/providers/youtube";

export type PlaybackSubtitleStatusTone = "success" | "info" | "warning";
export type PlaybackSubtitleStateKind =
  | "disabled"
  | "selected"
  | "attached"
  | "available"
  | "late-lookup-pending"
  | "lookup-failed"
  | "missing";

export type PlaybackSubtitleState = {
  readonly kind: PlaybackSubtitleStateKind;
  readonly label: string;
  readonly tone: PlaybackSubtitleStatusTone;
  readonly detail?: string;
};

export type PlaybackSubtitleStateOptions = {
  readonly attached?: boolean;
  readonly lateLookup?: "pending" | "failed";
};

export function describePlaybackSubtitleStatus(
  stream: StreamInfo | null | undefined,
  subLang: string,
  options: PlaybackSubtitleStateOptions = {},
): string {
  return projectPlaybackSubtitleState(stream, subLang, options).label;
}

export function projectPlaybackSubtitleState(
  stream: StreamInfo | null | undefined,
  subLang: string,
  options: PlaybackSubtitleStateOptions = {},
): PlaybackSubtitleState {
  const hardSub = stream ? selectedHardSubLanguage(stream) : undefined;
  if (hardSub)
    return { kind: "selected", label: `hardsub ${hardSub}`, tone: "success", detail: hardSub };
  const live = stream?.playbackSubtitle;
  if (live) {
    if (live.id === 0) return { kind: "disabled", label: "subtitles off in mpv", tone: "info" };
    if (!live.visible) return { kind: "disabled", label: "subtitles hidden in mpv", tone: "info" };
    const track = truncateLine(sanitizeTerminalText(live.title || live.language || ""), 48);
    return {
      kind: "selected",
      label: track ? `subtitle playing · ${track}` : "subtitle playing",
      tone: "success",
    };
  }
  if (subLang === "none") return { kind: "disabled", label: "subtitles disabled", tone: "info" };
  if (options.attached) {
    return { kind: "attached", label: "subtitle attached", tone: "success" };
  }

  if (stream?.subtitle) {
    return {
      kind: "selected",
      label: "subtitle selected",
      tone: "success",
      detail: stream.subtitle,
    };
  }

  const subtitleCount =
    stream?.subtitleList?.length || stream?.providerResolveResult?.subtitles?.length || 0;
  if (subtitleCount > 0) {
    return {
      kind: "available",
      label: `${subtitleCount} subtitle ${subtitleCount === 1 ? "track" : "tracks"} available`,
      tone: "info",
    };
  }

  if (isYoutubePlaybackStream(stream)) {
    const plan = buildYoutubeSubtitlePreferencePlan(subLang);
    if (subLang === "none" || plan.mpvSlang === "no") {
      return { kind: "disabled", label: "subtitles disabled", tone: "info" };
    }
    if (options.lateLookup === "failed") {
      return { kind: "lookup-failed", label: "subtitles not found", tone: "warning" };
    }
    if (plan.statusHint) {
      return { kind: "available", label: plan.statusHint, tone: "success" };
    }
  }

  if (!stream) {
    return { kind: "missing", label: "no subtitles yet", tone: "info" };
  }

  const hardSubLanguages = hardSubInventory(stream);
  if (hardSubLanguages.length > 0) {
    return {
      kind: "available",
      label: `hardsub available ${hardSubLanguages.slice(0, 3).join("/")}`,
      tone: "success",
    };
  }

  if (options.lateLookup === "pending") {
    return { kind: "late-lookup-pending", label: "subtitle lookup pending", tone: "info" };
  }

  if (options.lateLookup === "failed") {
    return { kind: "lookup-failed", label: "subtitle lookup failed", tone: "warning" };
  }

  return { kind: "missing", label: "subtitles not found", tone: "warning" };
}

function isYoutubePlaybackStream(stream: StreamInfo | null | undefined): boolean {
  if (!stream) return false;
  return stream.requiresYtdl === true || isYoutubeWatchUrl(stream.url);
}

/** The status as the playing screen says it, after the word "Subtitles". */
export function compactPlaybackSubtitleStatus(status: string): string {
  const track = /^subtitle playing · (.+)$/u.exec(status)?.[1];
  if (track) return track;
  const count = /^(\d+) subtitle tracks? available$/u.exec(status)?.[1];
  if (count) return `${count} to pick from`;
  if (/^hardsub\b/u.test(status)) return "in the picture";
  switch (status) {
    case "subtitle attached":
    case "subtitle selected":
    case "subtitle playing":
      return "on";
    case "subtitles disabled":
    case "subtitles off in mpv":
      return "off";
    case "subtitles hidden in mpv":
      return "hidden";
    case "subtitle lookup pending":
      return "looking";
    case "subtitles not found":
    case "subtitle lookup failed":
      return "none found";
    default:
      return status;
  }
}
