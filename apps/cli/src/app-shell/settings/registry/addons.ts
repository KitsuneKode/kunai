import {
  addStremioAddon,
  enableStremioAddons,
  isStremioAddonInstalled,
  readInstalledStremioAddons,
  removeStremioAddonFromConfig,
  STREMIO_ADDONS_DISABLED,
  STREMIO_ADDONS_RISK_WARNING,
  stremioAddonsEnabled,
  type InstalledStremioAddon,
} from "@/domain/provider/stremio-addons";

import type { SettingRowDef, SettingsRegistryContext } from "../types";

/**
 * The saved addons and the ones in the draft. Settings saves as it goes, so
 * the saved list still holds an addon in the moment after it is switched off:
 * its row stays for that moment and can put it back, instead of vanishing
 * under the cursor.
 */
function knownAddons(ctx: SettingsRegistryContext): InstalledStremioAddon[] {
  const byId = new Map<string, InstalledStremioAddon>();
  for (const addon of [
    ...readInstalledStremioAddons(ctx.persistedConfig?.stremioAddons),
    ...readInstalledStremioAddons(ctx.config.stremioAddons),
  ]) {
    byId.set(addon.providerId, addon);
  }
  return [...byId.values()];
}

/**
 * Stremio addons: sources the user installs by URL. Kunai ships none.
 *
 * Enabling, adding, and removing take effect in the running session at the
 * next resolve, with no restart.
 */
export function addonSettingsRows(ctx: SettingsRegistryContext): SettingRowDef[] {
  const addons = knownAddons(ctx);
  const globallyOff = !stremioAddonsEnabled(ctx.config);
  return [
    {
      kind: "submenu",
      id: "experimentalStremioAddons",
      effectTiming: "next-playback",
      label: "Experimental: Stremio addons",
      detail: "Servers other people run, which you choose. Off until you turn it on",
      configKeys: ["experimentalStremioAddons", "stremioAddonsRiskAcknowledgedAt"],
      summarize: (config) => (stremioAddonsEnabled(config) ? "On" : "Off"),
      subtitle: (config) =>
        stremioAddonsEnabled(config)
          ? "Turning it off applies from the next video."
          : config.stremioAddonsRiskAcknowledgedAt
            ? "Applies from the next video. No restart needed."
            : STREMIO_ADDONS_RISK_WARNING,
      // The first choice is always "keep" — Enter on the default selection
      // can never switch the feature, only an explicit move to Enable does.
      buildChoices: (choiceCtx) =>
        stremioAddonsEnabled(choiceCtx.config)
          ? [
              { value: "keep-on", label: "Keep addons on" },
              { value: "disable", label: "Disable addons" },
            ]
          : [
              { value: "keep-off", label: "Keep addons off" },
              { value: "enable", label: "Enable addons" },
            ],
      onPick: (config, value) => {
        if (value === "enable") {
          // Reuses the stored acknowledgement when one exists, so a re-enable
          // does not ask to see the risk text again.
          return { ...config, ...enableStremioAddons(config, new Date().toISOString()) };
        }
        if (value === "disable") {
          // Only the flag: the acknowledgement and the installed list stay.
          return { ...config, experimentalStremioAddons: false };
        }
        return config;
      },
    },
    {
      kind: "subheading",
      id: "subheading:stremio-addons",
      label: "Stremio addons",
      detail:
        "Sources for films and series that you add yourself. Kunai ships none and plays their HTTP streams through a local relay",
      configKeys: ["stremioAddons"],
    },
    {
      kind: "text",
      id: "stremioAddonAdd",
      effectTiming: "next-playback",
      configKeys: ["stremioAddons"],
      label: "Add a source",
      detail:
        "Paste a Stremio addon address (stremio://, home, /configure, or /manifest.json). Goes to the end of your order",
      placeholder: "Paste the source address, then press Enter",
      // A configured addon's URL can hold an account token, so it is masked
      // as it is typed and never shown again.
      sensitive: true,
      // Nothing is stored in this row: each confirmed paste adds one source.
      read: () => "",
      summarize: (config) => {
        const count = readInstalledStremioAddons(config.stremioAddons).length;
        return count === 0 ? "none installed" : `${count} installed`;
      },
      apply: (config, value, displayName) => {
        if (!value.trim() || !stremioAddonsEnabled(config)) return config;
        const result = addStremioAddon(config.stremioAddons, value, displayName);
        return result.ok ? { ...config, stremioAddons: result.entries } : config;
      },
      validate: (value) => {
        if (!stremioAddonsEnabled(ctx.config)) {
          return "Stremio addons are off. Turn them on in the row above first.";
        }
        if (!value.trim()) return null;
        const result = addStremioAddon(ctx.config.stremioAddons, value);
        if (!result.ok) return result.reason;
        return result.added ? null : "That source is already installed.";
      },
      inspect: async (value, inspectCtx, signal) => {
        if (!inspectCtx.container.inspectStremioAddon) {
          return { ok: false, reason: "The source could not be checked right now." };
        }
        const inspected = await inspectCtx.container.inspectStremioAddon(value, { signal });
        if (!inspected.ok) return inspected;
        if (inspected.inspection.kind === "needs-configuration") {
          return {
            ok: false,
            reason: inspected.inspection.unusableReason ?? inspected.inspection.summary,
          };
        }
        return {
          ok: true,
          summary: inspected.inspection.summary,
          canonicalValue: inspected.addon.manifestUrl,
          displayName: inspected.manifestName,
          defaultKeep: inspected.inspection.kind === "playable",
        };
      },
    },
    ...addons.map((addon): SettingRowDef => ({
      kind: "boolean",
      id: `stremioAddon:${addon.providerId}`,
      effectTiming: "next-playback",
      configKeys: [
        "stremioAddons",
        "provider",
        "providerPriority",
        "disabledProviders",
        "titleProviderPreferences",
      ],
      label: `Keep ${addon.displayName}`,
      detail: `${addon.host}: ${globallyOff ? `${STREMIO_ADDONS_DISABLED}. ` : ""}turn it off to remove it and its place in your order. To pause it, turn the source off below instead`,
      read: (config) => isStremioAddonInstalled(config.stremioAddons, addon.providerId),
      write: (config, value) => {
        if (!value) return removeStremioAddonFromConfig(config, addon.providerId);
        const result = addStremioAddon(config.stremioAddons, addon.manifestUrl, addon.entry.name);
        return result.ok ? { ...config, stremioAddons: result.entries } : config;
      },
    })),
  ];
}
