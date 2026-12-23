import type { ProviderExternalIds } from "@kunai/types";

export function parseExternalIds(value: string | null): ProviderExternalIds | undefined {
  if (!value) return undefined;
  try {
    // SAFETY: this column is only ever written from a ProviderExternalIds.
    const parsed = JSON.parse(value) as ProviderExternalIds;
    return typeof parsed === "object" && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function parseHeaders(value: string): Record<string, string> {
  try {
    // SAFETY: this column is only ever written from a header record.
    const parsed = JSON.parse(value) as Record<string, string>;
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}
