const LEGACY_VIDEASY_PROVIDER_IDS = ["vidking"] as const;

/** Canonical provider id for persisted config/cache migration (legacy ids folded). */
export function migrateLegacyProviderId(providerId: string): string {
  return (LEGACY_VIDEASY_PROVIDER_IDS as readonly string[]).includes(providerId)
    ? "videasy"
    : providerId;
}
