import type { SettingRowDef, SettingsRegistryContext } from "../types";

export function updateSettingsRows(_ctx: SettingsRegistryContext): SettingRowDef[] {
  return [
    {
      kind: "subheading",
      id: "subheading:updates",
      label: "Updates",
      detail: "New versions of Kunai",
    },
    {
      kind: "boolean",
      id: "updateChecksEnabled",
      effectTiming: "next-launch",
      configKeys: ["updateChecksEnabled"],
      label: "Update checks",
      detail: "Look for a new version when Kunai starts",
      read: (config) => config.updateChecksEnabled,
      write: (config, value) => ({ ...config, updateChecksEnabled: value }),
    },
    {
      kind: "boolean",
      id: "autoApplyBinaryUpdates",
      effectTiming: "next-launch",
      configKeys: ["autoApplyBinaryUpdates"],
      label: "Install updates by itself",
      detail:
        "In the background, ready the next time you start Kunai. If you installed with a package manager, Kunai only tells you",
      // Auto-apply cannot run with checks off (BinaryAutoUpdater requires both),
      // so showing the toggle then would offer a switch that does nothing.
      gate: { predicate: (config) => config.updateChecksEnabled },
      read: (config) => config.autoApplyBinaryUpdates,
      write: (config, value) => ({ ...config, autoApplyBinaryUpdates: value }),
    },
  ];
}
