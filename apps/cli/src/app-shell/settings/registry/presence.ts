import { presenceStatusDetail } from "@/services/presence/presence-status-line";
import type { PresenceSnapshot, PresenceStatus } from "@/services/presence/PresenceService";

import { settingsDraftPatch } from "../persist";
import type { SettingRowDef, SettingsRegistryContext } from "../types";
import {
  describeDiscordClientId,
  PRESENCE_PRIVACY_OPTIONS,
  PRESENCE_PROVIDER_OPTIONS,
} from "./shared";

function resolvePresenceStatus(
  config: SettingsRegistryContext["config"],
  snapshot: PresenceSnapshot | null,
): PresenceStatus {
  return snapshot?.status ?? (config.presenceProvider === "off" ? "disabled" : "idle");
}

function presenceConnectionLabel(
  config: SettingsRegistryContext["config"],
  status: PresenceStatus,
): string {
  if (config.presenceProvider !== "discord") return "Connect to Discord";
  if (status === "ready") return "Disconnect Discord";
  if (status === "unavailable" || status === "error") return "Try Discord again";
  return "Connect to Discord";
}

function presenceConnectionDetail(
  config: SettingsRegistryContext["config"],
  status: PresenceStatus,
): string {
  if (config.presenceProvider !== "discord") {
    return "Turn on Show on Discord first";
  }
  if (status === "ready") return "Stop showing what you watch";
  if (status === "unavailable" || status === "error") {
    return "It did not work last time";
  }
  return "Check that it works before you play something";
}

export function presenceSettingsRows(ctx: SettingsRegistryContext): SettingRowDef[] {
  const status = resolvePresenceStatus(ctx.config, ctx.presenceSnapshot);
  return [
    {
      kind: "subheading",
      id: "subheading:presence",
      label: "Discord",
      detail: "Show what you watch on your Discord profile",
    },
    {
      kind: "enum",
      id: "presenceProvider",
      effectTiming: "immediate",
      configKeys: ["presenceProvider"],
      label: "Show on Discord",
      detail: "Friends see what you are watching",
      options: PRESENCE_PROVIDER_OPTIONS,
      presentation: "submenu",
      read: (config) => config.presenceProvider,
      write: (config, value) => ({
        ...config,
        presenceProvider: value as typeof config.presenceProvider,
      }),
    },
    {
      kind: "enum",
      id: "presencePrivacy",
      effectTiming: "immediate",
      configKeys: ["presencePrivacy"],
      label: "What friends see",
      detail: "The title and episode, or only that Kunai is open",
      options: PRESENCE_PRIVACY_OPTIONS,
      presentation: "submenu",
      read: (config) => config.presencePrivacy,
      write: (config, value) => ({
        ...config,
        presencePrivacy: value as typeof config.presencePrivacy,
      }),
    },
    {
      kind: "status",
      id: "presenceStatus",
      label: "Connection",
      detail:
        ctx.presenceSnapshot?.detail ??
        (ctx.config.presenceProvider === "off" ? "Off" : "Ready to connect"),
      tone:
        status === "ready"
          ? "success"
          : status === "unavailable" || status === "error"
            ? "warning"
            : "info",
    },
    {
      kind: "text",
      id: "presenceDiscordClientId",
      effectTiming: "immediate",
      configKeys: ["presenceDiscordClientId"],
      label: "Your own Discord app",
      detail: "The application ID, if you made one. Most people leave this empty",
      placeholder: "Paste the application ID, then press Enter",
      envOverride: "KUNAI_DISCORD_CLIENT_ID",
      read: (config) => config.presenceDiscordClientId,
      apply: (config, value) => ({ ...config, presenceDiscordClientId: value.trim() }),
      validate: (value) =>
        !value.trim() || /^\d{12,32}$/.test(value.trim())
          ? null
          : "An application ID is only numbers. Clear it to use the one Kunai comes with.",
    },
    {
      kind: "action",
      id: "presenceConnection",
      label: presenceConnectionLabel(ctx.config, status),
      detail: presenceConnectionDetail(ctx.config, status),
      run: async (actionCtx) => {
        if (actionCtx.config.presenceProvider !== "discord") {
          return "Turn on Show on Discord first.";
        }
        const currentSnapshot = actionCtx.container.presence.getSnapshot();
        if (currentSnapshot.status === "ready") {
          const snapshot = await actionCtx.container.presence.disconnect("settings-disconnect");
          return `Discord: ${presenceStatusDetail(snapshot.status, snapshot.detail)}`;
        }

        const { applySettingsToRuntime } =
          await import("@/app/bootstrap/apply-settings-to-runtime");
        const changes = settingsDraftPatch(
          actionCtx.config,
          actionCtx.persistedConfig ?? actionCtx.container.config.getRaw(),
        );
        const presencePatch = Object.fromEntries(
          Object.entries(changes).filter(([key]) => key.startsWith("presence")),
        );
        await applySettingsToRuntime({ container: actionCtx.container, next: presencePatch });
        const snapshot = await actionCtx.container.presence.connect();
        return `Discord: ${presenceStatusDetail(snapshot.status, snapshot.detail)}`;
      },
    },
    {
      kind: "status",
      id: "presenceClientIdStatus",
      label: "Discord app in use",
      detail: describeDiscordClientId(ctx.config),
      tone: !ctx.config.presenceDiscordClientId?.trim() ? "info" : "success",
    },
  ];
}
