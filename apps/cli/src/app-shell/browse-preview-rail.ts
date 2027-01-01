import { countLabel } from "@/domain/text-display";

import type { BrowseShellOption } from "./types";

export function browseResultStatusLine(input: {
  readonly resultSubtitle: string;
  readonly resultFilter: string;
  readonly displayCount: number;
  readonly totalCount: number;
}): { readonly primary?: string; readonly secondary?: string } {
  const trimmedFilter = input.resultFilter.trim();
  const hasSubtitle = input.resultSubtitle.trim().length > 0;

  if (!hasSubtitle) {
    return input.displayCount > 0 ? { primary: countLabel(input.displayCount, "result") } : {};
  }

  if (trimmedFilter && input.displayCount !== input.totalCount) {
    return {
      primary: input.resultSubtitle,
      secondary: `${input.displayCount} of ${input.totalCount} shown`,
    };
  }

  return { primary: input.resultSubtitle };
}

function optionSearchText<T>(option: BrowseShellOption<T>): string {
  const facts: string[] = [];
  for (const fact of option.previewFacts ?? []) {
    if (fact.label) facts.push(fact.label);
    if (fact.detail) facts.push(fact.detail);
  }
  return [
    // The row says "Film"; people also type "movie" to narrow to films.
    option.previewMeta?.includes("Film") ? "movie" : undefined,
    option.label,
    option.detail,
    option.previewTitle,
    option.previewBody,
    option.previewNote,
    option.previewRating,
    ...(option.previewMeta ?? []),
    ...facts,
  ]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join(" ")
    .toLowerCase();
}

export function filterBrowseOptionsByResultFilter<T>(
  options: readonly BrowseShellOption<T>[],
  resultFilter: string,
): readonly BrowseShellOption<T>[] {
  const needle = resultFilter.trim().toLowerCase();
  if (!needle) return options;
  return options.filter((option) => optionSearchText(option).includes(needle));
}
