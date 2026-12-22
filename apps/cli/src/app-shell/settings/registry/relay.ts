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
      detail: "Gets fixes signed by Kunai between releases. Off: only when you ask",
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
      label: "Relay enabled",
      detail: "Off means Kunai asks sources directly, even with a relay address set",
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
      label: "Relay server URL",
      detail: "https:// user-owned relay endpoint, or local http://127.0.0.1 for dev",
      placeholder: "Type your relay server URL, then press Enter",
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
          : "Type a safe https:// relay URL or local http://127.0.0.1 URL.",
    },
    {
      kind: "text",
      id: "providerRelayToken",
      effectTiming: "next-launch",
      configKeys: ["providerRelay"],
      label: "Relay token",
      detail: "Bearer token when your relay requires authentication",
      placeholder: "Type your relay bearer token, then press Enter",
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
          : "Type a relay bearer token, or clear to unset.",
    },
    {
      kind: "boolean",
      id: "providerRelayFallbackToDirect",
      effectTiming: "next-launch",
      configKeys: ["providerRelay"],
      label: "Relay fallback",
      detail: "Ask the source directly when the relay fails",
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
      label: "Relay providers",
      detail: "Which sources use your relay",
      summarize: (config) => describeProviderRelayProviders(config),
      buildChoices: (choiceCtx) =>
        RELAY_CAPABLE_PROVIDER_OPTIONS.map((option) => {
          const enabled =
            choiceCtx.config.providerRelay.providers?.[option.value]?.enabled !== false;
          return {
            value: option.value,
            label: `${option.label}  ·  ${enabled ? "relay" : "direct"}`,
            detail: enabled
              ? "Metadata requests route through your relay when relay is active"
              : "Always use direct fetch for this provider",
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
      label: "Relay status",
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
      label: "DNS-over-HTTPS",
      detail:
        "On: look up source addresses with Cloudflare (1.1.1.1), then your own DNS. Video always uses your own DNS",
      envOverride: "KUNAI_DOH_DISABLE",
      read: (config) => config.providerDns !== "system",
      write: (config, value) => ({ ...config, providerDns: value ? "doh" : "system" }),
    },
  ];
}
