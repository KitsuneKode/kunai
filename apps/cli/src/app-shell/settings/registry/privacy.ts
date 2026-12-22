import type { KitsuneConfig } from "@/services/persistence/ConfigService";

import { formatRelativeTime } from "../../human-time";
import type { SettingRowDef, SettingsRegistryContext } from "../types";
import { storageSettingsRows } from "./storage";
import { updateSettingsRows } from "./updates";

const ANALYTICS_DETAIL =
  "Optional anonymous ping: a monthly id, the month you enabled it, the day, version, OS and architecture";

/**
 * Say when the last ping actually left, not just that the toggle is on.
 *
 * A setting that sends something on your behalf should be able to answer "and
 * when did it last do that" without the user opening a JSON payload or trusting
 * the switch. Silence here is what makes an opt-in feel like something happening
 * to you rather than something you turned on.
 *
 * Only shown while enabled: `lastAnalyticsPingAt` survives a disable so a
 * re-enable does not immediately re-send, and reporting a send date next to an
 * off switch would read as if it were still sending.
 */
export function analyticsSettingDetail(config: KitsuneConfig): string {
  if (config.analytics !== "enabled") return ANALYTICS_DETAIL;

  const sentAt = config.lastAnalyticsPingAt;
  if (!sentAt) return `${ANALYTICS_DETAIL} · nothing sent yet`;

  // A hand-edited or corrupt config must not take the Settings screen down.
  // `toISOString()` throws on an invalid Date, and "finite and positive" is not
  // enough: anything past ECMAScript's ±8.64e15 ms range is invalid too, which
  // `Number.MAX_SAFE_INTEGER` comfortably is.
  const MAX_TIME_MS = 8.64e15;
  if (!Number.isFinite(sentAt) || sentAt <= 0 || sentAt > MAX_TIME_MS) return ANALYTICS_DETAIL;

  const when = formatRelativeTime(new Date(sentAt).toISOString());
  return when ? `${ANALYTICS_DETAIL} · last sent ${when}` : ANALYTICS_DETAIL;
}

/**
 * Shows the id the user actually owns, not the digest that goes on the wire.
 * A prefix is enough to tell one identity from another across a rotation, which
 * is the only question this line has to answer.
 */
function installIdDetail(config: KitsuneConfig): string {
  // Same rule as the ping detail above: a hand-edited or partial config must
  // not take the Settings screen down, so this cannot assume the key is present.
  const id = typeof config.installId === "string" ? config.installId.trim() : "";
  if (!id) return "No identifier exists yet";
  return `${id.slice(0, 8)}… · stays on this computer; Kunai sends a scrambled code that changes monthly`;
}

export function privacySettingsRows(ctx: SettingsRegistryContext): SettingRowDef[] {
  return [
    {
      kind: "section",
      id: "section:privacy",
      label: "Privacy & System",
      tabLabel: "Privacy",
      detail: "Usage analytics, updates, diagnostics, and reset actions",
    },
    {
      kind: "subheading",
      id: "subheading:analytics",
      label: "Analytics & Privacy",
    },
    {
      kind: "boolean",
      id: "usageAnalytics",
      effectTiming: "immediate",
      configKeys: ["analytics", "installId", "analyticsCohort"],
      label: "Usage analytics",
      detail: analyticsSettingDetail(ctx.config),
      read: (config) => config.analytics === "enabled",
      write: (config, value) =>
        value
          ? { ...config, analytics: "enabled" }
          : { ...config, analytics: "disabled", installId: "", analyticsCohort: "" },
    },
    {
      kind: "action",
      id: "rotateInstallId",
      label: "Rotate install id",
      detail: installIdDetail(ctx.config),
      // Only meaningful while enabled: disabling already clears the id, so
      // offering rotation next to an off switch would imply one still exists.
      gate: { predicate: (config) => config.analytics === "enabled" },
      run: async (actionCtx) => {
        // The service owns what a rotation writes: a new id, a new cohort and
        // cadence, and no log of pings sent under the old one.
        const rotated = await actionCtx.container.usageAnalytics.rotateIdentity();
        if (!rotated) return "Analytics was turned off in another Kunai window; nothing to rotate.";
        return `New install id ${rotated.installId.slice(0, 8)}. Earlier messages can't be linked to it.`;
      },
    },
    ...updateSettingsRows(ctx),
    {
      kind: "subheading",
      id: "subheading:advanced",
      label: "Advanced",
    },
    {
      kind: "boolean",
      id: "showMemory",
      effectTiming: "immediate",
      configKeys: ["showMemory"],
      label: "Memory panel",
      detail:
        "Hidden by default. Use /memory during playback for app, mpv, total, heap, and swap usage",
      read: (config) => config.showMemory,
      write: (config, value) => ({ ...config, showMemory: value }),
    },
    ...storageSettingsRows(ctx),
  ];
}
