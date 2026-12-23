import type { Container } from "@/container";

import type { ProviderPickerSources } from "./provider-picker-status";
import type { ShellPickerOption } from "./types";

/** Below this width the row state shrinks to its one- or two-word form. */
const COMPACT_COLUMNS = 72;

/**
 * The three stores a picker row is read from: global provider health, observed
 * endpoint quarantine, and the failure streak on the title in hand. Quarantine
 * is counted once here, not once per row.
 */
export function providerPickerSources(
  container: Pick<Container, "providerHealth" | "endpointHealth" | "titleProviderHealth">,
  titleId: string | undefined,
  columns = Number.POSITIVE_INFINITY,
): ProviderPickerSources & { readonly compact: boolean } {
  const quarantined = container.endpointHealth.countQuarantinedByProvider();
  return {
    getProviderHealth: (providerId) => container.providerHealth.get(providerId),
    getQuarantinedEndpoints: (providerId) => quarantined.get(providerId) ?? 0,
    getTitleFailure: (providerId) =>
      titleId ? container.titleProviderHealth.getFailure(titleId, providerId) : null,
    compact: columns < COMPACT_COLUMNS,
  };
}

/**
 * The same rows for the list shell (the picker offered while a stream is still
 * resolving), where the state leads the detail because there is no badge.
 */
export function providerOptionsForListShell(
  options: readonly ShellPickerOption<string>[],
): readonly ShellPickerOption<string>[] {
  return options.map((option) => ({
    ...option,
    detail: [option.badge, option.detail].filter(Boolean).join(". "),
  }));
}
