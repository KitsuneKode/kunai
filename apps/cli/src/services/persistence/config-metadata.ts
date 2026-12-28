import { MPV_HWDEC_MODES } from "@kunai/config";

import type { KitsuneConfig } from "./ConfigService";

export type ConfigSection =
  | "general"
  | "recommendations"
  | "providers"
  | "language"
  | "playback"
  | "offline"
  | "presence"
  | "updates";

export type ConfigEffectTiming =
  | "immediate"
  | "after-save"
  | "next-resolve"
  | "next-playback"
  | "next-player-process";

export type ConfigPrivacy = "local" | "sensitive";

export type ConfigMetadataEntry<K extends keyof KitsuneConfig = keyof KitsuneConfig> = {
  readonly key: K;
  readonly label: string;
  readonly section: ConfigSection;
  readonly effect: ConfigEffectTiming;
  readonly privacy: ConfigPrivacy;
  readonly editable: boolean;
  readonly options?: readonly string[];
  readonly envOverride?: string;
};

export const CONFIG_METADATA = [
  {
    key: "defaultMode",
    label: "Default startup mode",
    section: "general",
    effect: "after-save",
    privacy: "local",
    editable: true,
    options: ["series", "anime"],
  },
  {
    key: "footerHints",
    label: "Footer hints",
    section: "general",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["detailed", "minimal"],
  },
  {
    key: "companionPet",
    label: "Mascot & tips",
    section: "general",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["auto", "off"],
    envOverride: "KUNAI_PET",
  },
  {
    key: "sounds",
    label: "Sounds",
    section: "general",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "terminalStatus",
    label: "Tab and taskbar",
    section: "general",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "theme",
    label: "Theme",
    section: "general",
    effect: "immediate",
    privacy: "local",
    editable: true,
    envOverride: "KUNAI_THEME",
  },
  {
    key: "discoverShowOnStartup",
    label: "Recommendations on startup",
    section: "recommendations",
    effect: "after-save",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "discoverMode",
    label: "Recommendation mode",
    section: "recommendations",
    effect: "after-save",
    privacy: "local",
    editable: true,
    options: ["auto", "unified", "anime-only", "series-only"],
  },
  {
    key: "recommendationRailEnabled",
    label: "Post-playback recommendations",
    section: "recommendations",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "showWatchTimeStats",
    label: "Watch-time stats",
    section: "recommendations",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "recoveryMode",
    label: "Recovery mode",
    section: "playback",
    effect: "next-playback",
    privacy: "local",
    editable: true,
    options: ["guided", "fallback-first", "manual"],
  },
  {
    key: "providerDns",
    label: "Provider DNS",
    section: "providers",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["doh", "system"],
  },
  {
    key: "sourceUpdates",
    label: "Source updates",
    section: "providers",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "startupPriority",
    label: "Startup priority",
    section: "playback",
    effect: "next-resolve",
    privacy: "local",
    editable: true,
    options: ["balanced", "fast", "quality-first"],
  },
  {
    key: "inlineTrailers",
    label: "Trailers in the page",
    section: "playback",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "mpvHwdec",
    label: "Hardware decoding",
    section: "playback",
    effect: "next-player-process",
    privacy: "local",
    editable: true,
    options: [...MPV_HWDEC_MODES],
  },
  {
    key: "mpvAvsyncRecovery",
    label: "A/V sync recovery",
    section: "playback",
    effect: "next-playback",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "prePlayConfirm",
    label: "Confirm before play",
    section: "playback",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["off", "when-choices", "always"],
  },
  {
    key: "downloadsEnabled",
    label: "Offline downloads",
    section: "offline",
    effect: "after-save",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "powerSaverMode",
    label: "Power Saver",
    section: "offline",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "downloadPath",
    label: "Download path",
    section: "offline",
    effect: "after-save",
    privacy: "sensitive",
    editable: true,
  },
  {
    key: "presenceProvider",
    label: "Presence",
    section: "presence",
    effect: "after-save",
    privacy: "local",
    editable: true,
    options: ["off", "discord"],
  },
  {
    key: "presencePrivacy",
    label: "Presence privacy",
    section: "presence",
    effect: "immediate",
    privacy: "local",
    editable: true,
    options: ["full", "private"],
  },
  {
    key: "presenceDiscordClientId",
    label: "Discord client ID",
    section: "presence",
    effect: "after-save",
    privacy: "sensitive",
    editable: true,
    envOverride: "KUNAI_DISCORD_CLIENT_ID",
  },
  {
    key: "presenceDiscordOpenUrl",
    label: "Discord open URL",
    section: "presence",
    effect: "after-save",
    privacy: "sensitive",
    editable: true,
  },
  {
    key: "watchTogether",
    label: "Watch together",
    section: "presence",
    effect: "next-playback",
    privacy: "sensitive",
    editable: true,
  },
  {
    key: "providerPriority",
    label: "Series and films order",
    section: "providers",
    effect: "after-save",
    privacy: "local",
    editable: true,
  },
  {
    key: "animeProviderPriority",
    label: "Anime order",
    section: "providers",
    effect: "after-save",
    privacy: "local",
    editable: true,
  },
  {
    key: "youtubeProviderPriority",
    label: "YouTube order",
    section: "providers",
    effect: "after-save",
    privacy: "local",
    editable: true,
  },
  {
    key: "disabledProviders",
    label: "Disabled providers",
    section: "providers",
    effect: "after-save",
    privacy: "local",
    editable: true,
  },
  {
    key: "stremioAddons",
    label: "Stremio addons",
    section: "providers",
    // The provider list is built once per run, so an added addon is used from
    // the next start. A removed one stops being asked on the next resolve.
    effect: "after-save",
    // A configured addon's URL can hold the user's own account token.
    privacy: "sensitive",
    editable: true,
  },
  {
    key: "experimentalStremioAddons",
    label: "Experimental: Stremio addons",
    section: "providers",
    // A disable is honoured at the next resolve; addons installed while the
    // feature was off at startup are only loaded after a restart.
    effect: "next-resolve",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
  {
    key: "stremioAddonsRiskAcknowledgedAt",
    label: "Stremio addons risk acknowledgement",
    section: "providers",
    effect: "next-resolve",
    privacy: "local",
    editable: false,
  },
  {
    key: "providerRelay",
    label: "Provider relay",
    section: "providers",
    effect: "next-resolve",
    privacy: "sensitive",
    editable: true,
    envOverride: "KUNAI_RELAY_BASE_URL",
  },
  {
    key: "updateChecksEnabled",
    label: "Update checks",
    section: "updates",
    effect: "after-save",
    privacy: "local",
    editable: true,
    options: ["on", "off"],
  },
] as const satisfies readonly ConfigMetadataEntry[];

export function getConfigMetadata<K extends (typeof CONFIG_METADATA)[number]["key"]>(
  key: K,
): Extract<(typeof CONFIG_METADATA)[number], { readonly key: K }> {
  const entry = CONFIG_METADATA.find((candidate) => candidate.key === key);
  if (!entry) {
    throw new Error(`Unknown config metadata key: ${String(key)}`);
  }
  return entry as Extract<(typeof CONFIG_METADATA)[number], { readonly key: K }>;
}
