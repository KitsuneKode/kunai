import type { SettingRowDef, SettingsRegistryContext } from "../types";
import { DISCOVER_ITEM_LIMIT_OPTIONS, DISCOVER_MODE_OPTIONS } from "./shared";

export function discoverSettingsRows(_ctx: SettingsRegistryContext): SettingRowDef[] {
  return [
    {
      kind: "subheading",
      id: "subheading:discover",
      label: "Suggestions",
      detail: "What Kunai suggests",
    },
    {
      kind: "boolean",
      id: "discoverShowOnStartup",
      effectTiming: "next-launch",
      configKeys: ["discoverShowOnStartup"],
      label: "Start with suggestions",
      detail: "Open on suggestions instead of the search page",
      read: (config) => config.discoverShowOnStartup,
      write: (config, value) => ({ ...config, discoverShowOnStartup: value }),
    },
    {
      kind: "enum",
      id: "discoverMode",
      effectTiming: "immediate",
      configKeys: ["discoverMode"],
      label: "Suggest from",
      detail: "Which kinds of titles to suggest",
      options: DISCOVER_MODE_OPTIONS,
      presentation: "submenu",
      read: (config) => config.discoverMode,
      write: (config, value) => ({ ...config, discoverMode: value as typeof config.discoverMode }),
    },
    {
      kind: "enum",
      id: "discoverItemLimit",
      effectTiming: "immediate",
      configKeys: ["discoverItemLimit"],
      label: "How many to suggest",
      detail: "For suggestions, /random and /surprise",
      options: DISCOVER_ITEM_LIMIT_OPTIONS,
      presentation: "submenu",
      read: (config) => String(config.discoverItemLimit),
      write: (config, value) => ({
        ...config,
        discoverItemLimit: Number(value) || config.discoverItemLimit,
      }),
    },
    {
      kind: "boolean",
      id: "recommendationRailEnabled",
      effectTiming: "next-playback",
      configKeys: ["recommendationRailEnabled"],
      label: "Suggest something after a video",
      detail: "Three titles to pick from when a video ends",
      read: (config) => config.recommendationRailEnabled,
      write: (config, value) => ({ ...config, recommendationRailEnabled: value }),
    },
    {
      kind: "boolean",
      id: "showWatchTimeStats",
      effectTiming: "immediate",
      configKeys: ["showWatchTimeStats"],
      label: "Show time watched",
      detail: "Beside suggestions and in your history",
      read: (config) => config.showWatchTimeStats,
      write: (config, value) => ({ ...config, showWatchTimeStats: value }),
    },
  ];
}
