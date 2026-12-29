import {
  buildCategorySections,
  canSaveFilterQuery,
  savedFilterDefaultName,
  type SavedFilter,
} from "@/domain/search/categories";
import {
  canonicalGenre,
  filterChoiceState,
  filterGroupsFor,
  filterWordsFor,
  genreExistsFor,
  parseYearToken,
  setFilterChoice,
  yearToken,
} from "@/domain/search/filter-catalog";
import { removeFilterWordFromState, serializeFilterStateQuery } from "@/domain/search/filter-query";
import {
  clearFilterStateKey,
  filterStateToSearchIntent,
  normalizeFilterState,
  type FilterState,
  type SearchIntent,
  type WatchFilter,
} from "@/domain/search/SearchIntent";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";
import type { SearchFilterEvidence } from "@/services/search/SearchRoutingService";
import { isJsonNumber, isJsonString, type JsonValue } from "@kunai/types";

import type {
  PhoneCategories,
  PhoneCategory,
  PhoneCategorySection,
  PhoneFilterChip,
  PhoneFilterChoice,
  PhoneFilterChoiceState,
  PhoneFilterGroup,
  PhoneFilters,
  PhoneLane,
  PhoneLaneOption,
} from "./phone-types";

type ChipDraft = { -readonly [K in keyof PhoneFilterChip]: PhoneFilterChip[K] };
type GroupDraft = { -readonly [K in keyof PhoneFilterGroup]: PhoneFilterGroup[K] };
type CategoryDraft = { -readonly [K in keyof PhoneCategory]: PhoneCategory[K] };

export type ParsedPhoneFilterString = {
  readonly state: FilterState;
  readonly queryText: string;
  readonly canonical: string;
  readonly errors: number;
};

export type PrunedPhoneFilters = {
  readonly state: FilterState;
  readonly drop?: string;
};

export type PhoneChipsResult = {
  readonly chips: readonly PhoneFilterChip[];
  readonly note?: string;
};

export type PreparedPhoneSearch = {
  readonly intent: string | SearchIntent;
  readonly textQuery: string;
  readonly watchedFilter?: WatchFilter;
  readonly filterState: FilterState;
  readonly canonical: string;
  readonly errors: number;
};

export const MAX_FILTER_QUERY = 400;
export const MAX_SEARCH_PAGE = 20;
export const MAX_SAVED_NAME = 80;
const MIN_YEAR = 1880;

export const PHONE_LANES: readonly { readonly id: PhoneLane; readonly label: string }[] = [
  { id: "screen", label: "Films and series" },
  { id: "anime", label: "Anime" },
];

export function laneLabel(lane: PhoneLane): string {
  return PHONE_LANES.find((entry) => entry.id === lane)?.label ?? "Films and series";
}

/** Validates a lane parameter from the page. Empty defaults to `screen`; anything unknown is refused. */
export function parsePhoneLane(raw: string | null | undefined): PhoneLane | null {
  if (raw === null || raw === undefined || raw === "") return "screen";
  if (raw === "screen" || raw === "anime") return raw;
  return null;
}

/** Validates a 1-indexed pagination number within bounds. */
export function parsePhonePage(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return 1;
  if (!/^\d+$/.test(raw)) return null;
  const page = Number(raw);
  return Number.isInteger(page) && page >= 1 && page <= MAX_SEARCH_PAGE ? page : null;
}

/** Parses a filter string into normalized FilterState without trusting raw tokens. */
export function parsePhoneFilterString(raw: string): ParsedPhoneFilterString {
  const trimmed = raw.trim().slice(0, MAX_FILTER_QUERY);
  if (!trimmed) {
    return {
      state: normalizeFilterState({ query: "" }),
      queryText: "",
      canonical: "",
      errors: 0,
    };
  }
  const parsed = parseSearchIntentText(trimmed);
  const state = normalizeFilterState({ ...parsed.filterState, query: "" });
  return {
    state,
    queryText: parsed.filterState.query,
    canonical: serializeFilterStateQuery(state),
    errors: parsed.errors.length,
  };
}

/** Parses a typed year, decade, or range into a validated FilterState year. */
export function parsePhoneYearInput(raw: string, currentYear: number): FilterState["year"] | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  const maxYear = currentYear + 5;
  const validYear = (value: number) => value >= MIN_YEAR && value <= maxYear;

  if (/^\d{4}$/.test(text)) {
    const year = Number(text);
    return validYear(year) ? year : null;
  }

  const fullDecade = /^(\d{3})0s$/.exec(text);
  if (fullDecade) {
    const from = Number(`${fullDecade[1]}0`);
    return validYear(from) ? { from, to: from + 9 } : null;
  }

  const shortDecade = /^(\d)0s$/.exec(text);
  if (shortDecade) {
    const digit = Number(shortDecade[1]);
    const currentDecadeDigit = Math.floor((currentYear % 100) / 10);
    const century = digit <= currentDecadeDigit ? 2000 : 1900;
    const from = century + digit * 10;
    return validYear(from) ? { from, to: from + 9 } : null;
  }

  const range = /^(\d{4})\s*(?:-|\.\.|–|to)\s*(\d{4})$/.exec(text);
  if (range) {
    const left = Number(range[1]);
    const right = Number(range[2]);
    if (!validYear(left) || !validYear(right)) return null;
    return { from: Math.min(left, right), to: Math.max(left, right) };
  }

  const openAfter = /^(\d{4})(?:\.\.|\+)$/.exec(text) ?? /^from\s+(\d{4})$/.exec(text);
  if (openAfter) {
    const from = Number(openAfter[1]);
    return validYear(from) ? { from } : null;
  }

  const openBefore = /^\.\.(\d{4})$/.exec(text);
  if (openBefore) {
    const to = Number(openBefore[1]);
    return validYear(to) ? { to } : null;
  }

  const beforeWord = /^before\s+(\d{4})$/.exec(text);
  if (beforeWord) {
    const limit = Number(beforeWord[1]);
    return validYear(limit - 1) ? { to: limit - 1 } : null;
  }

  return parseYearToken(text);
}

/** Drops choices that the target lane or type cannot apply, naming them in plain words. */
export function pruneIncompatibleFilters(
  previous: FilterState,
  updated: FilterState,
  lane: PhoneLane,
  year: number,
  reasonOverride?: string,
): PrunedPhoneFilters {
  const newGroups = filterGroupsFor({
    lane,
    type: updated.type,
    year,
    downloads: false,
  });
  const allowedGenres = new Set(
    newGroups.find((group) => group.key === "genres")?.choices.map((choice) => choice.id) ?? [],
  );
  const allowedKeys = new Set(newGroups.map((group) => group.key));

  let next = updated;
  const dropped: string[] = [];

  for (const genre of previous.genres) {
    const id = canonicalGenre(genre);
    if (!allowedGenres.has(id)) {
      const label = filterWordsFor(normalizeFilterState({ genres: [id] }))[0]?.label ?? genre;
      dropped.push(label);
      next = setFilterChoice(next, "genres", id, "off");
    }
  }
  for (const genre of previous.withoutGenres ?? []) {
    const id = canonicalGenre(genre);
    if (!allowedGenres.has(id)) {
      const label =
        filterWordsFor(normalizeFilterState({ withoutGenres: [id] }))[0]?.label ?? `not ${genre}`;
      dropped.push(label);
      next = setFilterChoice(next, "genres", id, "off");
    }
  }

  for (const key of ["maxMinutes", "origin", "status"] as const) {
    if (next[key] !== undefined && !allowedKeys.has(key)) {
      const label =
        filterWordsFor(normalizeFilterState({ [key]: next[key] }))[0]?.label ?? String(next[key]);
      dropped.push(label);
      next = clearFilterStateKey(next, key);
    }
  }

  if (dropped.length === 0) return { state: next };
  const reason =
    reasonOverride ??
    (next.type === "series"
      ? "not in Series"
      : next.type === "movie"
        ? "not in Films"
        : "films only");
  return {
    state: next,
    drop: `Dropped ${dropped.join(", ")} (${reason})`,
  };
}

function caveatReason(key: string, hasTextQuery: boolean, lane: PhoneLane): string | undefined {
  if (key === "maxMinutes") {
    return hasTextQuery ? "Title search cannot filter by length." : "Length only filters films.";
  }
  if (key === "genres") return "Some genres are not in this catalog.";
  if (key === "status" && lane !== "anime") return "Status only filters anime.";
  if (key === "origin" && lane === "anime") return "Language only filters films and series.";
  return undefined;
}

/** Builds removable chips from `filterWordsFor`, attaching caveats when a source could not honor a filter. */
export function buildPhoneChips(input: {
  readonly state: FilterState;
  readonly lane: PhoneLane;
  readonly year: number;
  readonly evidence?: SearchFilterEvidence;
  readonly hasTextQuery?: boolean;
  readonly ignoredErrors?: number;
}): PhoneChipsResult {
  const { state, lane, year, evidence, hasTextQuery = false, ignoredErrors = 0 } = input;
  const words = filterWordsFor(state);
  const reasons = new Set<string>();

  const chips: PhoneFilterChip[] = words.map((word) => {
    let withoutState = removeFilterWordFromState(state, word);
    if (word.key === "type") {
      withoutState = pruneIncompatibleFilters(state, withoutState, lane, year).state;
    }
    let caveat: string | undefined;
    if (evidence) {
      const applied = evidence.upstream.includes(word.key) || evidence.local.includes(word.key);
      if (!applied) caveat = "ignored";
      else if (evidence.unsupported.includes(word.key)) caveat = "partly ignored";
      if (caveat) {
        const why = caveatReason(word.key, hasTextQuery, lane);
        if (why) reasons.add(why);
      }
    }
    const chip: ChipDraft = {
      key: word.key,
      label: word.label,
      without: serializeFilterStateQuery(withoutState),
    };
    if (word.key === "genres" && word.label.startsWith("not ")) chip.excluded = true;
    if (caveat) chip.caveat = caveat;
    return chip;
  });

  if (ignoredErrors > 0) {
    reasons.add(
      `${ignoredErrors === 1 ? "1 unrecognized filter" : `${ignoredErrors} unrecognized filters`} ignored.`,
    );
  }
  const note = reasons.size > 0 ? [...reasons].join(" ") : undefined;
  return { chips, note };
}

function nextState(current: PhoneFilterChoiceState, canExclude: boolean): PhoneFilterChoiceState {
  if (canExclude) {
    if (current === "off") return "on";
    if (current === "on") return "not";
    return "off";
  }
  return current === "on" ? "off" : "on";
}

/** Builds the Filters sheet model straight from `filterGroupsFor`, precomputing every valid transition. */
export function buildPhoneFilters(input: {
  readonly lane: PhoneLane;
  readonly f: string;
  readonly year: number;
  readonly typedYear?: string;
}): PhoneFilters | { readonly error: string } {
  const { lane, year, typedYear } = input;
  const parsed = parsePhoneFilterString(input.f);
  let state = parsed.state;
  let notice: string | undefined;

  if (typedYear !== undefined) {
    const parsedYear = parsePhoneYearInput(typedYear, year);
    if (!parsedYear) {
      return { error: "Enter a year like 1994 or a range like 1990-1999." };
    }
    const token = yearToken(parsedYear);
    if (token) state = setFilterChoice(state, "year", token, "on");
  }

  const baseGroups = filterGroupsFor({
    lane,
    type: state.type,
    year,
    downloads: false,
  });

  const activeYearId = yearToken(state.year);
  const groupsWithActiveYear = activeYearId
    ? baseGroups.map((group) => {
        if (group.key !== "year" || group.choices.some((choice) => choice.id === activeYearId)) {
          return group;
        }
        const activeLabel =
          filterWordsFor(state).find((word) => word.key === "year")?.label ?? activeYearId;
        return {
          ...group,
          choices: [{ id: activeYearId, label: activeLabel }, ...group.choices],
        };
      })
    : baseGroups;

  const groups: PhoneFilterGroup[] = groupsWithActiveYear.map((group) => {
    const words = filterWordsFor(state)
      .filter((word) => word.key === group.key)
      .map((word) => word.label);
    const summary = words.length > 0 ? words.join(", ") : undefined;
    let clear: string | undefined;
    if (summary) {
      let cleared = clearFilterStateKey(state, group.key);
      if (group.key === "type") {
        cleared = pruneIncompatibleFilters(state, cleared, lane, year).state;
      }
      clear = serializeFilterStateQuery(cleared);
    }

    const choices: PhoneFilterChoice[] = group.choices.map((choice) => {
      const current = filterChoiceState(state, group.key, choice.id);
      const target = nextState(current, group.canExclude);
      const updated = setFilterChoice(state, group.key, choice.id, target);
      const resolved =
        group.key === "type"
          ? pruneIncompatibleFilters(state, updated, lane, year)
          : { state: updated, drop: undefined };
      const builtChoice: PhoneFilterChoice = {
        id: choice.id,
        label: choice.label,
        state: current,
        next: serializeFilterStateQuery(resolved.state),
      };
      return resolved.drop ? { ...builtChoice, drop: resolved.drop } : builtChoice;
    });

    const builtGroup: GroupDraft = {
      key: group.key,
      label: group.label,
      pick: group.pick,
      canExclude: group.canExclude,
      choices,
    };
    if (summary) builtGroup.summary = summary;
    if (clear !== undefined) builtGroup.clear = clear;
    return builtGroup;
  });

  const lanes: PhoneLaneOption[] = PHONE_LANES.map((option) => {
    if (option.id === lane) {
      return { id: option.id, label: option.label, f: serializeFilterStateQuery(state) };
    }
    const adapted = pruneIncompatibleFilters(
      state,
      state,
      option.id,
      year,
      `not in ${option.label}`,
    );
    const laneOption: PhoneLaneOption = {
      id: option.id,
      label: option.label,
      f: serializeFilterStateQuery(adapted.state),
    };
    return adapted.drop ? { ...laneOption, drop: adapted.drop } : laneOption;
  });

  const canonical = serializeFilterStateQuery(state);
  const { chips } = buildPhoneChips({ state, lane, year });
  if (parsed.errors > 0) notice = `${parsed.errors} unrecognized filter ignored`;

  const result: PhoneFilters = {
    lane,
    lanes,
    f: canonical,
    groups,
    chips,
    canSave: canSaveFilterQuery(canonical),
    defaultName: savedFilterDefaultName(canonical),
  };
  return notice ? { ...result, notice } : result;
}

/** Builds Categories straight from `domain/search/categories.ts`. */
export function buildPhoneCategories(input: {
  readonly lane: PhoneLane;
  readonly year: number;
  readonly saved: readonly SavedFilter[];
}): PhoneCategories {
  const sections = buildCategorySections({
    lane: input.lane,
    year: input.year,
    savedFilters: input.saved,
  })
    .filter(
      (section): section is typeof section & { id: PhoneCategorySection["id"] } =>
        section.id === "start" ||
        section.id === "yours" ||
        section.id === "genre" ||
        section.id === "decade",
    )
    .map((section): PhoneCategorySection => ({
      id: section.id,
      label: section.label,
      items: section.items.map((item): PhoneCategory => {
        const category: CategoryDraft = {
          id: item.id,
          name: item.name,
          f: item.query,
          lane: item.lane === "anime" ? "anime" : "screen",
        };
        if (item.detail) category.detail = item.detail;
        if (item.savedId) category.savedId = item.savedId;
        return category;
      }),
    }));

  return {
    lane: input.lane,
    lanes: PHONE_LANES,
    sections,
  };
}

/** Validates a saved-filter name: non-empty, plain single line, bounded length. */
export function sanitizeSavedFilterName(raw: JsonValue | undefined): string | null {
  if (!isJsonString(raw)) return null;
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > MAX_SAVED_NAME) return null;
  if ([...cleaned].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
    return null;
  }
  return cleaned;
}

/** Validates a filter query against the shared model for `lane` before saving it. */
export function validateSavedFilterQuery(
  raw: JsonValue | undefined,
  lane: PhoneLane,
  year: number,
): string | null {
  if (!isJsonString(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_FILTER_QUERY) return null;
  const parsed = parseSearchIntentText(trimmed);
  if (parsed.errors.length > 0) return null;
  const state = parsed.filterState;
  if (filterWordsFor(state).length === 0) return null;

  if (state.type !== undefined && state.type !== "movie" && state.type !== "series") return null;
  const genreValid = (name: string) =>
    lane === "anime"
      ? genreExistsFor(name, "anime")
      : genreExistsFor(name, "movie") || genreExistsFor(name, "series");
  if (!state.genres.every(genreValid) || !(state.withoutGenres ?? []).every(genreValid)) {
    return null;
  }

  const groups = filterGroupsFor({ lane, type: "movie", year, downloads: false });
  if (state.origin !== undefined) {
    const origins = groups.find((group) => group.key === "origin")?.choices ?? [];
    if (!origins.some((choice) => choice.id === state.origin)) return null;
  }
  if (state.status !== undefined && lane !== "anime") return null;
  if (state.maxMinutes !== undefined && lane !== "screen") return null;
  if (state.year !== undefined) {
    const maxYear = year + 5;
    const valid = (value: number) => value >= MIN_YEAR && value <= maxYear;
    if (isJsonNumber(state.year)) {
      if (!valid(state.year)) return null;
    } else {
      if (state.year.from !== undefined && !valid(state.year.from)) return null;
      if (state.year.to !== undefined && !valid(state.year.to)) return null;
    }
  }
  return serializeFilterStateQuery(state);
}

/** Turns phone search params (`q` + `f` + `lane`) into a `SearchIntent` and watched-filter rule. */
export function preparePhoneSearch(input: {
  readonly query: string | SearchIntent;
  readonly lane: PhoneLane;
  readonly f?: string;
}): PreparedPhoneSearch {
  const parsed = isJsonString(input.query) ? parsePhoneFilterString(input.f ?? "") : null;
  const textQuery = isJsonString(input.query)
    ? [input.query.trim(), parsed?.queryText ?? ""].filter(Boolean).join(" ")
    : input.query.query;
  const filterState = parsed?.state ?? normalizeFilterState({ query: "" });
  const canonical = parsed?.canonical ?? "";
  const mode = input.lane === "anime" ? "anime" : "series";
  const intent: string | SearchIntent = !isJsonString(input.query)
    ? input.query
    : canonical
      ? filterStateToSearchIntent({ ...filterState, query: textQuery }, mode)
      : textQuery;
  const watched = isJsonString(intent) ? undefined : intent.filters.watched;
  return {
    intent,
    textQuery,
    watchedFilter: watched && watched !== "any" ? watched : undefined,
    filterState,
    canonical,
    errors: parsed?.errors ?? 0,
  };
}

/** Reconciles catalog filter evidence after local `watched` narrowing on the phone. */
export function reconcilePhoneEvidence(
  evidence: SearchFilterEvidence | undefined,
  appliedWatched: boolean,
): SearchFilterEvidence | undefined {
  if (!evidence) return undefined;
  if (!appliedWatched) return evidence;
  return {
    upstream: evidence.upstream,
    local: evidence.local.includes("watched") ? evidence.local : [...evidence.local, "watched"],
    unsupported: evidence.unsupported.filter((key) => key !== "watched"),
  };
}
