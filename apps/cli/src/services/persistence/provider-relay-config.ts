import { normalizeRelayBaseUrl } from "@kunai/relay";
import { isJsonObject, isJsonString, type ProviderRelayConfig } from "@kunai/types";

import { normalizeOptionalSecret } from "./config-scalar-normalizers";
import { DEFAULT_CONFIG } from "./ConfigStore";

function flag<T>(value: T): boolean | undefined {
  return value === true ? true : value === false ? false : undefined;
}

export function normalizeProviderRelayConfig<T>(value: T): ProviderRelayConfig {
  if (!isJsonObject(value)) return DEFAULT_CONFIG.providerRelay;
  const providers: Record<string, { enabled?: boolean }> = {};
  for (const [id, provider] of Object.entries(
    isJsonObject(value.providers) ? value.providers : {},
  )) {
    if (!id.trim() || !isJsonObject(provider)) continue;
    const enabled = flag(provider.enabled);
    providers[id.trim()] = enabled === undefined ? {} : { enabled };
  }
  const enabled = flag(value.enabled);
  return {
    ...(enabled === undefined ? null : { enabled }),
    baseUrl: isJsonString(value.baseUrl) ? (normalizeRelayBaseUrl(value.baseUrl) ?? "") : "",
    token: normalizeOptionalSecret(value.token),
    fallbackToDirect: value.fallbackToDirect !== false,
    providers,
  };
}
