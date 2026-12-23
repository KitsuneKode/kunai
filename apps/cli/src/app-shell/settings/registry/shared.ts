import {
  AUDIO_PREFERENCE_OPTIONS,
  PROVIDER_QUALITY_PREFERENCE_OPTIONS,
  SUBTITLE_PREFERENCE_OPTIONS,
} from "@/domain/media/media-preferences";
import { getConfigMetadata } from "@/services/persistence/config-metadata";
import type {
  DiscoverMode,
  HdrMode,
  KitsuneConfig,
  QuitNearEndBehavior,
  QuitNearEndThresholdMode,
} from "@/services/persistence/ConfigService";
import { resolvePresenceClientIdSource } from "@/services/presence/PresenceServiceImpl";
import { HDR_MODES, MPV_HWDEC_MODES, type MpvHwdecMode } from "@kunai/config";
import type { StartupPriority } from "@kunai/types";

import type { EnumOption } from "../types";

// Setup and settings share one catalog (`domain/media/media-preferences.ts`).
// Keeping a second copy here is what let the two surfaces drift apart.
export const SUBTITLE_SETTINGS_OPTIONS: readonly EnumOption[] = SUBTITLE_PREFERENCE_OPTIONS;

export const YOUTUBE_QUALITY_SETTINGS_OPTIONS: readonly EnumOption[] = [
  { value: "1080p", label: "1080p", detail: "Default" },
  { value: "best", label: "Best available", detail: "The highest the upload has" },
  { value: "2160p", label: "4K (2160p)", detail: "When the upload has it" },
  { value: "1440p", label: "1440p", detail: "Never higher than this" },
  { value: "720p", label: "720p", detail: "For slower connections" },
  { value: "480p", label: "480p", detail: "Uses the least data" },
];

export const AUDIO_SETTINGS_OPTIONS: readonly EnumOption[] = AUDIO_PREFERENCE_OPTIONS;

/** Provider-stream quality ceiling; shared by the per-lane profile rows and downloads. */
export const PROVIDER_QUALITY_SETTINGS_OPTIONS: readonly EnumOption[] =
  PROVIDER_QUALITY_PREFERENCE_OPTIONS;

export const PRE_PLAY_CONFIRM_SETTINGS_OPTIONS: readonly EnumOption[] = [
  {
    value: "off",
    label: "Off",
    detail: "Start straight away",
  },
  {
    value: "when-choices",
    label: "When there is a choice",
    detail: "Only if there is more than one server, quality or language",
  },
  {
    value: "always",
    label: "Always",
    detail: "Ask every time",
  },
];

// Exhaustive by type: a mode added to HDR_MODES fails to compile until it has a row.
const HDR_MODE_META = {
  auto: {
    label: "Auto",
    detail: "Let mpv decide. It shows HDR as normal colour unless mpv.conf says otherwise",
  },
  passthrough: {
    label: "Show HDR",
    detail: "For HDR screens. Needs mpv with gpu-next",
  },
  "tone-map": {
    label: "Turn HDR into normal colour",
    detail: "For screens without HDR. Overrides mpv.conf",
  },
  "sdr-only": {
    label: "Avoid HDR",
    detail: "Pick the version without HDR when the quality is the same",
  },
} as const satisfies Record<HdrMode, { readonly label: string; readonly detail: string }>;

export const HDR_MODE_OPTIONS: readonly EnumOption[] = HDR_MODES.map((value) => ({
  value,
  label: HDR_MODE_META[value].label,
  detail: HDR_MODE_META[value].detail,
}));

const MPV_HWDEC_MODE_META = {
  "mpv-default": {
    label: "Let mpv decide",
    detail: "Use what mpv.conf says",
  },
  auto: {
    label: "Auto",
    detail: "Use the graphics card if it works on this computer",
  },
  "auto-safe": {
    label: "mpv auto-safe",
    detail: "mpv picks from the ones it knows are safe",
  },
  "auto-copy": {
    label: "mpv auto-copy",
    detail: "Slower, but works with more video filters",
  },
  off: {
    label: "Off",
    detail: "Use the processor only",
  },
  vaapi: {
    label: "VA-API",
    detail: "Intel and AMD on Linux",
  },
  nvdec: {
    label: "NVDEC",
    detail: "NVIDIA",
  },
  vdpau: {
    label: "VDPAU",
    detail: "Older NVIDIA cards on Linux",
  },
  vulkan: {
    label: "Vulkan",
    detail: "Newer cards with Vulkan video",
  },
  qsv: {
    label: "Quick Sync",
    detail: "Intel",
  },
  videotoolbox: {
    label: "VideoToolbox",
    detail: "Mac",
  },
  d3d11va: {
    label: "D3D11VA",
    detail: "Windows",
  },
  dxva2: {
    label: "DXVA2",
    detail: "Older Windows computers",
  },
} as const satisfies Record<MpvHwdecMode, { readonly label: string; readonly detail: string }>;

export const MPV_HWDEC_MODE_OPTIONS: readonly EnumOption[] = MPV_HWDEC_MODES.map((value) => ({
  value,
  label: MPV_HWDEC_MODE_META[value].label,
  detail: MPV_HWDEC_MODE_META[value].detail,
}));

export const ANIME_TITLE_SETTINGS_OPTIONS: readonly EnumOption[] = [
  { value: "english", label: "English", detail: "Attack on Titan" },
  { value: "romaji", label: "Romaji", detail: "Shingeki no Kyojin" },
  { value: "native", label: "Japanese", detail: "進撃の巨人" },
  { value: "provider", label: "As the source has it", detail: "Whatever the source calls it" },
];

export const QUIT_NEAR_END_BEHAVIOR_OPTIONS: readonly EnumOption[] = [
  {
    value: "continue" satisfies QuitNearEndBehavior,
    label: "Go on",
    detail: "Play the next episode, if autoplay is on",
  },
  {
    value: "pause" satisfies QuitNearEndBehavior,
    label: "Stop",
    detail: "Quitting always means stop",
  },
];

export const CONTINUE_SOURCE_PREFERENCE_OPTIONS: readonly EnumOption[] = [
  {
    value: "auto",
    label: "Auto",
    detail: "Your download if there is one, otherwise stream it",
  },
  {
    value: "local",
    label: "Downloads",
    detail: "Use your download whenever there is one",
  },
  {
    value: "stream",
    label: "Stream",
    detail: "Stream it even when you have a download",
  },
  {
    value: "ask",
    label: "Ask",
    detail: "Ask when you have both",
  },
];

export const QUIT_THRESHOLD_MODE_OPTIONS: readonly EnumOption[] = [
  {
    value: "credits-or-90-percent" satisfies QuitNearEndThresholdMode,
    label: "The credits",
    detail: "Or the last 5 seconds, when Kunai does not know where the credits start",
  },
  {
    value: "percent-only" satisfies QuitNearEndThresholdMode,
    label: "95% watched",
    detail: "The last few minutes of a film",
  },
  {
    value: "seconds-only" satisfies QuitNearEndThresholdMode,
    label: "Last 5 seconds",
    detail: "Right at the end",
  },
];

export const FOOTER_HINT_OPTIONS: readonly EnumOption[] = [
  {
    value: "detailed",
    label: "All",
    detail: "Every key that works on the page",
  },
  {
    value: "minimal",
    label: "A few",
    detail: "Only the most useful ones",
  },
];

export const DISCOVER_MODE_OPTIONS: readonly EnumOption[] = [
  {
    value: "auto" satisfies DiscoverMode,
    label: "Auto",
    detail: "Whatever you are searching",
  },
  {
    value: "unified" satisfies DiscoverMode,
    label: "Everything",
    detail: "Anime, series and films together",
  },
  {
    value: "anime-only" satisfies DiscoverMode,
    label: "Anime only",
    detail: "Only suggest anime",
  },
  {
    value: "series-only" satisfies DiscoverMode,
    label: "Series only",
    detail: "Only suggest series and films",
  },
];

export const DISCOVER_ITEM_LIMIT_OPTIONS: readonly EnumOption[] = [12, 24, 36, 48, 80].map(
  (count) => ({
    value: String(count),
    label: `${count} titles`,
    detail: count <= 24 ? "Quick to look through" : "For a longer look",
  }),
);

export const AUTO_CLEANUP_GRACE_DAY_OPTIONS: readonly EnumOption[] = [0, 1, 3, 7, 14, 30].map(
  (days) => ({
    value: String(days),
    label: days === 0 ? "Immediately" : days === 1 ? "1 day" : `${days} days`,
    detail:
      days === 0 ? "As soon as you finish" : `${days} day${days === 1 ? "" : "s"} after you finish`,
  }),
);

export const RECOVERY_MODE_OPTIONS: readonly EnumOption[] = [
  {
    value: "guided",
    label: "Try once more, then switch",
    detail: "Try the same source again, then go to the next one",
  },
  {
    value: "fallback-first",
    label: "Switch straight away",
    detail: "Go to the next source as soon as one is slow or fails",
  },
  {
    value: "manual",
    label: "Ask before switching",
    detail: "Never change source without asking",
  },
];

export const STARTUP_PRIORITY_OPTIONS: readonly EnumOption[] = [
  {
    value: "balanced" satisfies StartupPriority,
    label: "Balanced",
    detail: "1080p if it is ready soon",
  },
  {
    value: "fast" satisfies StartupPriority,
    label: "Fast",
    detail: "Play the first stream that works",
  },
  {
    value: "quality-first" satisfies StartupPriority,
    label: "Quality first",
    detail: "Wait a little for the best picture",
  },
];

export const PRESENCE_PROVIDER_OPTIONS: readonly EnumOption[] = [
  {
    value: "off",
    label: "Off",
    detail: "Nobody sees what you watch",
  },
  {
    value: "discord",
    label: "On",
    detail: "Needs the Discord desktop app",
  },
];

export const PRESENCE_PRIVACY_OPTIONS: readonly EnumOption[] = [
  {
    value: "full",
    label: "Title and episode",
    detail: "Everything, as it plays",
  },
  {
    value: "private",
    label: "Only that I am watching",
    detail: "No title",
  },
];

export function configLabel(key: Parameters<typeof getConfigMetadata>[0]): string {
  return getConfigMetadata(key).label;
}

export function describeDiscordClientId(config: KitsuneConfig): string {
  const source = resolvePresenceClientIdSource(config);
  if (source === "environment") return "From KUNAI_DISCORD_CLIENT_ID";
  if (config.presenceDiscordClientId?.trim()) return "Yours";
  return "The one Kunai comes with";
}
