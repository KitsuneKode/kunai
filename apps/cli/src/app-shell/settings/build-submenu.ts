import { hasCurrentLabel, markCurrentLabel, stripCurrentLabel } from "@/domain/current-label";

import type { ShellPickerOption } from "../types";
import type { SettingRowDef, SettingsRegistryContext } from "./types";

export type SettingsSubmenuView = {
  readonly title: string;
  readonly subtitle: string;
  readonly choices: readonly ShellPickerOption<string>[];
};

function markCurrent(
  options: readonly ShellPickerOption<string>[],
  current: string,
): ShellPickerOption<string>[] {
  return options.map((option) => ({
    ...option,
    label:
      option.value === current && hasCurrentLabel(option.label)
        ? option.label
        : markCurrentLabel(stripCurrentLabel(option.label), option.value === current),
  }));
}

export function buildSettingsSubmenuView(
  submenuId: string,
  ctx: SettingsRegistryContext,
  defById: ReadonlyMap<string, SettingRowDef>,
): SettingsSubmenuView | null {
  const def = defById.get(submenuId);
  if (!def) return null;

  if (def.kind === "submenu") {
    return {
      title: def.label,
      subtitle: def.subtitle?.(ctx.config) ?? def.summarize(ctx.config),
      choices: def.buildChoices(ctx),
    };
  }

  if (def.kind === "enum" && def.presentation !== "segment") {
    const current = def.read(ctx.config);
    return {
      title: def.label,
      subtitle: `Current ${def.options.find((option) => option.value === current)?.label ?? current}`,
      choices: markCurrent(
        def.options.map((option) => ({
          value: option.value,
          label: option.label,
          detail: option.detail,
        })),
        current,
      ),
    };
  }

  if (def.kind === "reorder") {
    const order = def.resolveOrder(ctx.config);
    const options = def.providerOptions(ctx);
    return {
      title: def.label,
      subtitle: "Kunai tries these from the top",
      choices: order.map((providerId, index) => {
        const option = options.find((entry) => entry.value === providerId);
        const name = option ? stripCurrentLabel(option.label) : providerId;
        return {
          value: providerId,
          label: `${index + 1}. ${name}`,
          detail:
            index === 0
              ? "Tried first"
              : `Tried ${index === 1 ? "second" : `after ${index} others`}`,
        };
      }),
    };
  }

  return null;
}
