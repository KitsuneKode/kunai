import type { SettingRowDef, SettingsRegistryContext } from "../types";
import { appearanceSettingsRows } from "./appearance";
import { discoverSettingsRows } from "./discover";
import { languageSettingsRows } from "./language";
import { FOOTER_HINT_OPTIONS } from "./shared";

const DEFAULT_MODE_OPTIONS = [
  { value: "series", label: "Series & films", detail: "Open on series and films" },
  { value: "anime", label: "Anime", detail: "Open on anime" },
  { value: "youtube", label: "YouTube", detail: "Open on YouTube" },
] as const;

export function generalSettingsRows(ctx: SettingsRegistryContext): SettingRowDef[] {
  return [
    {
      kind: "section",
      id: "section:general",
      label: "General",
      tabLabel: "General",
      detail: "How Kunai starts, looks and suggests",
    },
    {
      kind: "subheading",
      id: "subheading:startup-shell",
      label: "The app",
    },
    {
      kind: "enum",
      id: "defaultMode",
      effectTiming: "next-launch",
      configKeys: ["defaultMode"],
      label: "Start on",
      detail: "The tab Kunai opens on",
      options: DEFAULT_MODE_OPTIONS,
      presentation: "submenu",
      read: (config) => config.defaultMode,
      write: (config, value) => {
        if (value === "anime" || value === "youtube" || value === "series") {
          return { ...config, defaultMode: value };
        }
        return { ...config, defaultMode: "series" };
      },
    },
    {
      kind: "enum",
      id: "footerHints",
      effectTiming: "immediate",
      configKeys: ["footerHints"],
      label: "Key hints",
      detail: "How many keys to show at the bottom of the screen",
      options: FOOTER_HINT_OPTIONS,
      presentation: "submenu",
      read: (config) => config.footerHints,
      write: (config, value) =>
        value === "minimal"
          ? { ...config, footerHints: "minimal" }
          : { ...config, footerHints: "detailed" },
    },
    ...appearanceSettingsRows(ctx),
    {
      kind: "boolean",
      id: "companionPet",
      effectTiming: "immediate",
      configKeys: ["companionPet"],
      label: "Kanna",
      detail: "The fox who keeps you company",
      read: (config) => config.companionPet !== "off",
      write: (config, value) => ({ ...config, companionPet: value ? "auto" : "off" }),
    },
    {
      kind: "boolean",
      id: "sounds",
      effectTiming: "immediate",
      configKeys: ["sounds"],
      label: "Sounds",
      detail: "The intro, Kanna's purr and a finished download",
      read: (config) => config.sounds,
      write: (config, value) => ({ ...config, sounds: value }),
    },
    {
      kind: "boolean",
      id: "terminalStatus",
      effectTiming: "immediate",
      configKeys: ["terminalStatus"],
      label: "Tab and taskbar",
      detail: "What is playing as the tab's name, and how far along it is",
      read: (config) => config.terminalStatus,
      write: (config, value) => ({ ...config, terminalStatus: value }),
    },
    {
      kind: "boolean",
      id: "desktopNotifications",
      effectTiming: "immediate",
      configKeys: ["desktopNotifications"],
      label: "Desktop notifications",
      detail: "New episodes, finished downloads and updates, while Kunai is open",
      read: (config) => config.desktopNotifications,
      write: (config, value) => ({ ...config, desktopNotifications: value }),
    },
    {
      kind: "boolean",
      id: "tipsEnabled",
      effectTiming: "immediate",
      configKeys: ["tipsEnabled"],
      label: "Tips",
      detail: "One line the first time it helps, never twice",
      read: (config) => config.tipsEnabled,
      write: (config, value) => ({ ...config, tipsEnabled: value }),
    },
    {
      kind: "action",
      id: "resetTips",
      configKeys: ["seenTips"],
      label: "Reset tips",
      detail: "Show every tip once more",
      run: async (actionCtx) => {
        const count = actionCtx.container.config.seenTips.length;
        if (count === 0) {
          return "No tips have been shown yet.";
        }
        await actionCtx.container.config.update({ seenTips: [] });
        await actionCtx.container.config.save();
        return `Reset ${count} ${count === 1 ? "tip" : "tips"}. Each will show once more.`;
      },
    },
    ...languageSettingsRows(ctx),
    ...discoverSettingsRows(ctx),
  ];
}
