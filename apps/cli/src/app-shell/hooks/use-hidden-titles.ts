import { useMemo, useSyncExternalStore } from "react";

import type { BrowseShellOption, HiddenTitlesControl } from "../types";

const never = () => () => {};
const zero = () => 0;

/**
 * Rows without the titles someone said no to. Only lists Kunai chose are
 * trimmed: a search answers what was typed, so it still finds them.
 */
export function useHiddenTitles<T>(
  options: readonly BrowseShellOption<T>[],
  control: HiddenTitlesControl<T> | undefined,
  suggested: boolean,
): readonly BrowseShellOption<T>[] {
  const version = useSyncExternalStore(control?.subscribe ?? never, control?.version ?? zero);
  return useMemo(() => {
    // `version` moves when a title is hidden or brought back.
    if (!control || !suggested || version === 0) return options;
    return options.filter((option) => !control.has(option.value));
  }, [options, control, suggested, version]);
}
