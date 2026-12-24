import {
  describeProviderRelayProviders,
  describeRelaySectionSummary,
  isLikelyRelayToken,
  isSafeProviderRelayBaseUrl,
  RELAY_CAPABLE_PROVIDER_OPTIONS,
  toggleProviderRelayProvider,
  type RelayCapableProviderId,
} from "@/domain/provider-relay-settings";

import type { SettingRowDef, SettingsRegistryContext } from "../types";

export function relaySettingsRows(ctx: SettingsRegistryContext): SettingRowDef[] {
  return [
    ...providerDnsSettingsRows(),
    {
      kind: "boolean",
      id: "sourceUpdates",
      effectTiming: "immediate",
      configKeys: ["sourceUpdates"],
      label: "Fix sources automatically",
      detail: "Get fixes between releases. When it is off, only when you ask",
      read: (config) => config.sourceUpdates,
      write: (config, value) => ({ ...config, sourceUpdates: value }),
    },
    {
      kind: "subheading",
      id: "subheading:relay",
      label: "Relay",
      detail: "A server you run, for sources blocked in your region. Video never goes through it",
      configKeys: ["providerRelay"],
    },
    {
      kind: "boolean",
      id: "providerRelayEnabled",
      effectTiming: "next-launch",
      configKeys: ["providerRelay"],
      label: "Use a relay",
      detail: "When it is off, Kunai asks sources directly",
      read: (config) => config.providerRelay.enabled !== false,
      write: (config, value) => ({
        ...config,
        providerRelay: { ...config.providerRelay, enabled: value },
      }),
    },
    {
      kind: "text",
      id: "providerRelayBaseUrl",
      effectTiming: "next-launch",
      configKeys: ["providerRelay"],
      label: "Relay address",
      detail: "The https:// address of a relay you run",
      placeholder: "Paste the address of your relay, then press Enter",
      envOverride: "KUNAI_RELAY_BASE_URL",
      read: (config) => config.providerRelay.baseUrl?.trim() ?? "",
      apply: (config, value) => ({
        ...config,
        providerRelay: {
          ...config.providerRelay,
          baseUrl: value.trim(),
          ...(config.providerRelay.baseUrl?.trim() ? null : { enabled: true }),
        },
      }),
      validate: (value) =>
        !value.trim() || isSafeProviderRelayBaseUrl(value.trim())
          ? null
          : "The address has to start with https://, or be on this computer.",
    },
    {
      kind: "text",
      id: "providerRelayToken",
      effectTiming: "next-launch",
      configKeys: ["providerRelay"],
      label: "Relay password",
      detail: "If your relay asks for one",
      placeholder: "Paste the password, then press Enter",
      envOverride: "KUNAI_RELAY_TOKEN",
      sensitive: true,
      read: (config) => config.providerRelay.token?.trim() ?? "",
      apply: (config, value) => ({
        ...config,
        providerRelay: { ...config.providerRelay, token: value.trim() },
      }),
      validate: (value) =>
        !value.trim() || isLikelyRelayToken(value.trim())
          ? null
          : "Paste the password, or clear it.",
    },
    {
      kind: "boolean",
      id: "providerRelayFallbackToDirect",
      effectTiming: "next-launch",
      configKeys: ["providerRelay"],
      label: "If the relay fails",
      detail: "Ask the source directly instead",
      read: (config) => config.providerRelay.fallbackToDirect !== false,
      write: (config, value) => ({
        ...config,
        providerRelay: { ...config.providerRelay, fallbackToDirect: value },
      }),
    },
    {
      kind: "submenu",
      id: "providerRelayProviders",
      effectTiming: "next-launch",
      configKeys: ["providerRelay"],
      label: "Sources that use it",
      detail: "The rest are asked directly",
      summarize: (config) => describeProviderRelayProviders(config),
      buildChoices: (choiceCtx) =>
        RELAY_CAPABLE_PROVIDER_OPTIONS.map((option) => {
          const enabled =
            choiceCtx.config.providerRelay.providers?.[option.value]?.enabled !== false;
          return {
            value: option.value,
            label: `${option.label}, ${enabled ? "through the relay" : "direct"}`,
            detail: enabled
              ? "Asked through your relay. Video still comes straight to you"
              : "Always asked directly",
          };
        }),
      onPick: (config, value) => ({
        next: {
          ...config,
          providerRelay: toggleProviderRelayProvider(config, value as RelayCapableProviderId),
        },
        stay: true,
      }),
    },
    {
      kind: "status",
      id: "providerRelayStatus",
      label: "Right now",
      detail: describeRelaySectionSummary(ctx.config),
      tone: "info",
    },
  ];
}

/** Settings › Sources › Provider lookups. Needs no context: it reads only config. */
export function providerDnsSettingsRows(): SettingRowDef[] {
  return [
    {
      kind: "subheading",
      id: "subheading:provider-dns",
      label: "Find sources through",
      detail: "What to do when your network hides a source",
      configKeys: ["providerDns"],
    },
    {
      kind: "boolean",
      id: "providerDns",
      effectTiming: "immediate",
      configKeys: ["providerDns"],
      label: "Look up addresses privately",
      detail:
        "Ask Cloudflare (1.1.1.1) where a source is, over HTTPS, and where titles and posters are when your network hides them. Video always uses your own network",
      envOverride: "KUNAI_DOH_DISABLE",
      read: (config) => config.providerDns !== "system",
      write: (config, value) => ({ ...config, providerDns: value ? "doh" : "system" }),
    },
  ];
}
