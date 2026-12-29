import {
  filterStateToSearchIntent,
  type SearchIntent,
  type SearchIntentMode,
} from "./SearchIntent";
import {
  describeSearchIntentFilters,
  parseSearchIntentText,
  type ParsedSearchIntentText,
} from "./SearchIntentParser";

export type SearchIntentEngineResult = {
  readonly intent: SearchIntent;
  readonly chips: readonly string[];
  readonly warnings: readonly string[];
};

export type SearchIntentEngine = {
  fromText(
    text: string,
    context: { readonly currentMode: SearchIntentMode },
  ): SearchIntentEngineResult;
};

export function createSearchIntentEngine(): SearchIntentEngine {
  return {
    fromText(text, context) {
      const parsed = parseSearchIntentText(text);
      const intent = filterStateToSearchIntent(parsed.filterState, context.currentMode);

      return {
        intent,
        chips: describeSearchIntentFilters({
          filters: intent.filters,
          mode: parsed.mode,
          sort: intent.sort,
          errors: parsed.errors,
        }).filter((chip) => !chip.endsWith(" ignored")),
        warnings: searchIntentWarnings(parsed),
      };
    },
  };
}

export function searchIntentWarnings(parsed: ParsedSearchIntentText): readonly string[] {
  return [
    ...parsed.corrections.map((correction) => correction.message),
    ...parsed.errors.map(
      (error) => error.message ?? `Ignored unsupported filter ${error.key}:${error.value}`,
    ),
  ];
}
