import {
  canonicalGenre,
  filterChoiceState,
  filterGroupsFor,
  filterWordsFor,
  parseYearToken,
  setFilterChoice,
  yearToken,
  type FilterChoice,
  type FilterChoiceState,
  type FilterGroup,
  type FilterLane,
  type FilterWord,
} from "@/domain/search/filter-catalog";
import {
  clearFilterStateKey,
  normalizeFilterState,
  type FilterState,
} from "@/domain/search/SearchIntent";
import type { ShellMode } from "@/domain/types";

import { measureColumns } from "../shell-text";
import { PRESS, type StageKey } from "../stage/stage-parts";

export type FilterPanelContext = {
  readonly lane: FilterLane;
  readonly year: number;
  readonly downloads: boolean;
  readonly hasResults: boolean;
};

export type FilterPanelPane = "groups" | "choices";

export type FilterPanelState = {
  readonly draft: FilterState;
  readonly pane: FilterPanelPane;
  /** In narrow mode, `groupIndex === groups.length` focuses the "Show results" row. */
  readonly groupIndex: number;
  readonly choiceIndex: number;
  /** `-1` while focus stays in the typing box; `>= 0` once arrows enter the match list. */
  readonly matchIndex: number;
  readonly typed: string;
  readonly notice: string | null;
};

export type FilterPanelMatch =
  | {
      readonly kind: "choice";
      readonly group: FilterGroup;
      readonly choice: FilterChoice;
      readonly marks?: readonly (readonly [number, number])[];
    }
  | {
      readonly kind: "narrow";
      readonly text: string;
      readonly label: string;
    };

export type FilterPanelOutcome =
  | { readonly kind: "apply"; readonly filterState: FilterState }
  | { readonly kind: "save"; readonly filterState: FilterState }
  | { readonly kind: "narrow"; readonly text: string }
  | { readonly kind: "cancel" };

export function filterLaneForMode(mode: ShellMode): FilterLane {
  if (mode === "anime") return "anime";
  if (mode === "youtube") return "youtube";
  return "screen";
}

export function laneAsideLabel(lane: FilterLane): string {
  if (lane === "anime") return "Anime";
  if (lane === "youtube") return "YouTube";
  return "Series & films";
}

export function isWideFilterPanel(columns: number, plain: boolean): boolean {
  return !plain && columns >= 90;
}

export function groupsForPanel(
  draft: FilterState,
  context: FilterPanelContext,
): readonly FilterGroup[] {
  const base = filterGroupsFor({
    lane: context.lane,
    type: draft.type,
    year: context.year,
    downloads: context.downloads,
  });
  const activeYearId = yearToken(draft.year);
  if (!activeYearId) return base;

  return base.map((group) => {
    if (group.key !== "year") return group;
    if (group.choices.some((choice) => choice.id === activeYearId)) return group;
    const activeLabel =
      filterWordsFor(draft).find((word) => word.key === "year")?.label ?? activeYearId;
    return {
      ...group,
      choices: [{ id: activeYearId, label: activeLabel }, ...group.choices],
    };
  });
}

export function createFilterPanelState(
  initial: FilterState,
  context: FilterPanelContext,
  wide: boolean,
): FilterPanelState {
  const draft = normalizeFilterState(initial);
  const groups = groupsForPanel(draft, context);
  return {
    draft,
    pane: wide && groups.length === 1 ? "choices" : "groups",
    groupIndex: 0,
    choiceIndex: 0,
    matchIndex: -1,
    typed: "",
    notice: null,
  };
}

export function groupSummary(draft: FilterState, group: FilterGroup): string {
  return filterWordsFor(draft)
    .filter((word) => word.key === group.key)
    .map((word) => word.label)
    .join(", ");
}

export function nextChoiceState(
  current: FilterChoiceState,
  canExclude: boolean,
): FilterChoiceState {
  if (canExclude) {
    if (current === "off") return "on";
    if (current === "on") return "not";
    return "off";
  }
  return current === "on" ? "off" : "on";
}

export function spaceActionLabel(current: FilterChoiceState, canExclude: boolean): string {
  if (canExclude) {
    if (current === "off") return "turn on";
    if (current === "on") return "rule out";
    return "clear";
  }
  return current === "on" ? "turn off" : "turn on";
}

export function choiceDisplayLabel(choice: FilterChoice, state: FilterChoiceState): string {
  return state === "not" ? `not ${choice.label}` : choice.label;
}

export type FilterDraftUpdate = { readonly draft: FilterState; readonly notice: string | null };

/** Drop filters that the new Type does not support and name them in one line. */
function pruneIncompatibleForType(
  previous: FilterState,
  updated: FilterState,
  context: FilterPanelContext,
): FilterDraftUpdate {
  const newGroups = filterGroupsFor({
    lane: context.lane,
    type: updated.type,
    year: context.year,
    downloads: context.downloads,
  });
  const allowedGenres = new Set(
    newGroups.find((group) => group.key === "genres")?.choices.map((choice) => choice.id) ?? [],
  );
  const allowsLength = newGroups.some((group) => group.key === "maxMinutes");

  let next = updated;
  const dropped: string[] = [];

  for (const genre of previous.genres) {
    const id = canonicalGenre(genre);
    if (!allowedGenres.has(id)) {
      const word = filterWordsFor(normalizeFilterState({ genres: [id] }))[0]?.label ?? genre;
      dropped.push(word);
      next = setFilterChoice(next, "genres", id, "off");
    }
  }
  for (const genre of previous.withoutGenres ?? []) {
    const id = canonicalGenre(genre);
    if (!allowedGenres.has(id)) {
      const word =
        filterWordsFor(normalizeFilterState({ withoutGenres: [id] }))[0]?.label ?? `not ${genre}`;
      dropped.push(word);
      next = setFilterChoice(next, "genres", id, "off");
    }
  }

  if (next.maxMinutes !== undefined && !allowsLength) {
    const word =
      filterWordsFor(normalizeFilterState({ maxMinutes: next.maxMinutes }))[0]?.label ??
      `Under ${next.maxMinutes} minutes`;
    dropped.push(word);
    next = clearFilterStateKey(next, "maxMinutes");
  }

  if (dropped.length === 0) return { draft: next, notice: null };

  const reason =
    next.type === "series"
      ? "not in Series"
      : next.type === "movie"
        ? "not in Films"
        : "films only";
  return {
    draft: next,
    notice: `Dropped ${dropped.join(", ")} (${reason})`,
  };
}

export function toggleFilterPanelChoice(
  draft: FilterState,
  group: FilterGroup,
  choiceId: string,
  context: FilterPanelContext,
): FilterDraftUpdate {
  const current = filterChoiceState(draft, group.key, choiceId);
  const nextState = nextChoiceState(current, group.canExclude);
  const updated = setFilterChoice(draft, group.key, choiceId, nextState);
  if (group.key === "type") {
    return pruneIncompatibleForType(draft, updated, context);
  }
  return { draft: updated, notice: null };
}

export function removeActiveWord(
  draft: FilterState,
  word: FilterWord,
  context: FilterPanelContext,
): FilterDraftUpdate {
  if (word.key === "genres") {
    const raw = word.label.startsWith("not ") ? word.label.slice(4) : word.label;
    return {
      draft: setFilterChoice(draft, "genres", canonicalGenre(raw), "off"),
      notice: null,
    };
  }
  const updated = clearFilterStateKey(draft, word.key);
  if (word.key === "type") {
    return pruneIncompatibleForType(draft, updated, context);
  }
  return { draft: updated, notice: null };
}

export function clampFilterPanelState(
  state: FilterPanelState,
  context: FilterPanelContext,
  wide: boolean,
): FilterPanelState {
  const groups = groupsForPanel(state.draft, context);
  const maxGroup = wide ? Math.max(0, groups.length - 1) : groups.length;
  const groupIndex = Math.max(0, Math.min(state.groupIndex, maxGroup));
  const activeGroup = groups[Math.min(groupIndex, Math.max(0, groups.length - 1))];
  const choiceCount = activeGroup?.choices.length ?? 0;
  const choiceIndex = Math.max(0, Math.min(state.choiceIndex, Math.max(0, choiceCount - 1)));
  const matches = searchFilterMatches(state.typed, state.draft, context);
  const matchIndex =
    state.matchIndex < 0 || matches.length === 0
      ? -1
      : Math.min(state.matchIndex, matches.length - 1);
  const pane =
    wide && groups.length === 1
      ? "choices"
      : !wide && groupIndex >= groups.length
        ? "groups"
        : state.pane;

  if (
    groupIndex === state.groupIndex &&
    choiceIndex === state.choiceIndex &&
    matchIndex === state.matchIndex &&
    pane === state.pane
  ) {
    return state;
  }
  return { ...state, groupIndex, choiceIndex, matchIndex, pane };
}

export function clearFocusedGroup(
  state: FilterPanelState,
  context: FilterPanelContext,
  wide: boolean,
): FilterPanelState {
  const groups = groupsForPanel(state.draft, context);
  const group = groups[state.groupIndex];
  if (!group) return state;
  const updated = clearFilterStateKey(state.draft, group.key);
  const pruned =
    group.key === "type"
      ? pruneIncompatibleForType(state.draft, updated, context)
      : { draft: updated, notice: null };
  return clampFilterPanelState(
    { ...state, draft: pruned.draft, notice: pruned.notice },
    context,
    wide,
  );
}

export function clearAllFilters(
  state: FilterPanelState,
  context: FilterPanelContext,
  wide: boolean,
): FilterPanelState {
  return clampFilterPanelState(
    {
      ...state,
      draft: normalizeFilterState({ query: state.draft.query }),
      notice: null,
    },
    context,
    wide,
  );
}

const MIN_YEAR = 1880;

function formatYearChoiceLabel(year: NonNullable<FilterState["year"]>): string {
  return (
    filterWordsFor(normalizeFilterState({ year })).find((word) => word.key === "year")?.label ??
    yearToken(year) ??
    ""
  );
}

/** Parse a typed year, decade (`1970s`, `90s`), or range (`1994-1999`, `2010..`, `..1989`). */
export function parseTypedYearChoice(raw: string, currentYear: number): FilterChoice | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  const maxYear = currentYear + 5;
  const validYear = (value: number) => value >= MIN_YEAR && value <= maxYear;

  if (/^\d{4}$/.test(text)) {
    const year = Number(text);
    if (!validYear(year)) return null;
    return { id: String(year), label: String(year) };
  }

  const fullDecade = /^(\d{3})0s$/.exec(text);
  if (fullDecade) {
    const from = Number(`${fullDecade[1]}0`);
    if (!validYear(from)) return null;
    const token = `${from}..${from + 9}`;
    const parsed = parseYearToken(token);
    return parsed ? { id: token, label: formatYearChoiceLabel(parsed) } : null;
  }

  const shortDecade = /^(\d)0s$/.exec(text);
  if (shortDecade) {
    const digit = Number(shortDecade[1]);
    const currentDecadeDigit = Math.floor((currentYear % 100) / 10);
    const century = digit <= currentDecadeDigit ? 2000 : 1900;
    const from = century + digit * 10;
    const token = `${from}..${from + 9}`;
    const parsed = parseYearToken(token);
    return parsed ? { id: token, label: formatYearChoiceLabel(parsed) } : null;
  }

  const range = /^(\d{4})\s*(?:-|\.\.|–|to)\s*(\d{4})$/.exec(text);
  if (range) {
    const left = Number(range[1]);
    const right = Number(range[2]);
    if (!validYear(left) || !validYear(right)) return null;
    const from = Math.min(left, right);
    const to = Math.max(left, right);
    const token = `${from}..${to}`;
    const parsed = parseYearToken(token);
    return parsed ? { id: token, label: formatYearChoiceLabel(parsed) } : null;
  }

  const openAfter = /^(\d{4})(?:\.\.|\+)$/.exec(text) ?? /^from\s+(\d{4})$/.exec(text);
  if (openAfter) {
    const from = Number(openAfter[1]);
    if (!validYear(from)) return null;
    const token = `${from}..`;
    const parsed = parseYearToken(token);
    return parsed ? { id: token, label: formatYearChoiceLabel(parsed) } : null;
  }

  const openBefore = /^\.\.(\d{4})$/.exec(text);
  if (openBefore) {
    const to = Number(openBefore[1]);
    if (!validYear(to)) return null;
    const token = `..${to}`;
    const parsed = parseYearToken(token);
    return parsed ? { id: token, label: formatYearChoiceLabel(parsed) } : null;
  }

  const beforeWord = /^before\s+(\d{4})$/.exec(text);
  if (beforeWord) {
    const limit = Number(beforeWord[1]);
    if (!validYear(limit - 1)) return null;
    const token = `..${limit - 1}`;
    const parsed = parseYearToken(token);
    return parsed ? { id: token, label: formatYearChoiceLabel(parsed) } : null;
  }

  return null;
}

function matchChoiceText(
  choice: FilterChoice,
  groupLabel: string,
  query: string,
): { readonly rank: number; readonly marks?: readonly (readonly [number, number])[] } | null {
  const lowerLabel = choice.label.toLowerCase();
  const labelAt = lowerLabel.indexOf(query);
  if (labelAt === 0) {
    return { rank: 1, marks: [[0, query.length]] };
  }
  if (labelAt > 0) {
    const boundary = /[\s-/]/.test(lowerLabel[labelAt - 1] ?? "");
    return { rank: boundary ? 2 : 3, marks: [[labelAt, labelAt + query.length]] };
  }

  const lowerId = choice.id.toLowerCase();
  if (lowerId === query || lowerId.startsWith(query)) {
    return { rank: 2 };
  }

  for (const alias of choice.aliases ?? []) {
    const lowerAlias = alias.toLowerCase();
    if (lowerAlias.startsWith(query)) return { rank: 2 };
    if (lowerAlias.includes(query)) return { rank: 3 };
  }

  if (lowerId.includes(query)) return { rank: 3 };
  if (groupLabel.toLowerCase().startsWith(query)) return { rank: 4 };
  return null;
}

export function searchFilterMatches(
  typed: string,
  draft: FilterState,
  context: FilterPanelContext,
): readonly FilterPanelMatch[] {
  const trimmed = typed.trim();
  if (!trimmed) return [];
  const query = trimmed.toLowerCase();
  const groups = groupsForPanel(draft, context);

  type Ranked = {
    readonly rank: number;
    readonly groupOrder: number;
    readonly choiceOrder: number;
    readonly match: Extract<FilterPanelMatch, { readonly kind: "choice" }>;
  };

  const ranked: Ranked[] = [];
  const seenKeys = new Set<string>();

  const yearGroup = groups.find((group) => group.key === "year");
  if (yearGroup) {
    const typedYear = parseTypedYearChoice(trimmed, context.year);
    if (typedYear) {
      const existing = yearGroup.choices.find((choice) => choice.id === typedYear.id);
      const choice = existing ?? typedYear;
      seenKeys.add(`year:${choice.id}`);
      ranked.push({
        rank: 0,
        groupOrder: -1,
        choiceOrder: 0,
        match: { kind: "choice", group: yearGroup, choice },
      });
    }
  }

  groups.forEach((group, groupOrder) => {
    group.choices.forEach((choice, choiceOrder) => {
      const key = `${group.key}:${choice.id}`;
      if (seenKeys.has(key)) return;
      const hit = matchChoiceText(choice, group.label, query);
      if (!hit) return;
      seenKeys.add(key);
      ranked.push({
        rank: hit.rank,
        groupOrder,
        choiceOrder,
        match: { kind: "choice", group, choice, marks: hit.marks },
      });
    });
  });

  ranked.sort(
    (left, right) =>
      left.rank - right.rank ||
      left.groupOrder - right.groupOrder ||
      left.choiceOrder - right.choiceOrder,
  );

  const results: FilterPanelMatch[] = ranked.map((entry) => entry.match);
  if (context.hasResults) {
    results.push({
      kind: "narrow",
      text: trimmed,
      label: `Only titles with "${trimmed}"`,
    });
  }
  return results;
}

export function choiceGridColumns(
  group: FilterGroup,
  rightWidth: number,
  wide: boolean,
  plain: boolean,
): number {
  if (plain || !wide) return 1;
  if (group.choices.length <= 6) return 1;
  const maxLabel = Math.max(
    0,
    ...group.choices.map((choice) => measureColumns(choice.label) + (group.canExclude ? 4 : 0)),
  );
  // 4 columns for "▌ ✓ " plus 1 trailing column.
  const minCell = Math.max(16, Math.min(26, maxLabel + 5));
  return Math.min(3, Math.max(1, Math.floor((rightWidth + 2) / (minCell + 2))));
}

export type ChoiceMoveResult = { readonly index: number; readonly exitLeft: boolean };

export function moveChoiceIndex(
  current: number,
  count: number,
  cols: number,
  direction: "up" | "down" | "left" | "right",
): ChoiceMoveResult {
  if (count <= 0) return { index: 0, exitLeft: direction === "left" };
  const safe = Math.max(0, Math.min(current, count - 1));
  const col = safe % cols;

  if (direction === "right") {
    return {
      index: col + 1 < cols && safe + 1 < count ? safe + 1 : safe,
      exitLeft: false,
    };
  }
  if (direction === "left") {
    if (col > 0) return { index: safe - 1, exitLeft: false };
    return { index: safe, exitLeft: true };
  }
  if (direction === "down") {
    if (safe + cols < count) return { index: safe + cols, exitLeft: false };
    return { index: col, exitLeft: false };
  }
  // up
  if (safe - cols >= 0) return { index: safe - cols, exitLeft: false };
  let bottom = Math.floor((count - 1) / cols) * cols + col;
  if (bottom >= count) bottom -= cols;
  return { index: Math.max(0, bottom), exitLeft: false };
}

export function moveGroupIndex(current: number, count: number, direction: "up" | "down"): number {
  if (count <= 0) return 0;
  return (current + (direction === "down" ? 1 : -1) + count) % count;
}

export function submitTypedMatch(
  state: FilterPanelState,
  context: FilterPanelContext,
):
  | { readonly kind: "outcome"; readonly outcome: FilterPanelOutcome }
  | { readonly kind: "stay"; readonly state: FilterPanelState } {
  const trimmed = state.typed.trim();
  const matches = searchFilterMatches(trimmed, state.draft, context);
  const target = state.matchIndex >= 0 ? matches[state.matchIndex] : matches[0];
  if (!target) {
    return {
      kind: "stay",
      state: { ...state, notice: `No filter matches "${trimmed}" — Esc clears` },
    };
  }
  if (target.kind === "narrow") {
    return { kind: "outcome", outcome: { kind: "narrow", text: target.text } };
  }
  const current = filterChoiceState(state.draft, target.group.key, target.choice.id);
  if (current === "off") {
    const toggled = toggleFilterPanelChoice(state.draft, target.group, target.choice.id, context);
    return { kind: "outcome", outcome: { kind: "apply", filterState: toggled.draft } };
  }
  return { kind: "outcome", outcome: { kind: "apply", filterState: state.draft } };
}

export function filterPanelKeys(input: {
  readonly state: FilterPanelState;
  readonly context: FilterPanelContext;
  readonly wide: boolean;
  readonly matches: readonly FilterPanelMatch[];
  readonly canSave?: boolean;
  readonly plain?: boolean;
}): readonly StageKey[] {
  const { state, context, wide, matches, canSave = false, plain = false } = input;
  const hasAnyFilter = filterWordsFor(state.draft).length > 0;
  const saveHint: readonly StageKey[] =
    canSave && hasAnyFilter ? [{ key: "Ctrl+S", label: "save", press: "\x13" }] : [];
  const groups = groupsForPanel(state.draft, context);
  const leftKey = plain ? "Left" : "←";
  const rightKey = plain ? "Right" : "→";
  const downKey = plain ? "Down" : "↓";

  if (state.typed.trim().length > 0) {
    if (state.matchIndex < 0) {
      const first = matches[0];
      if (!first) return [{ key: "Esc", label: "clear", press: PRESS.escape }];
      if (first.kind === "narrow") {
        return [
          { key: "Enter", label: "narrow results", press: PRESS.enter },
          { key: "Esc", label: "clear", press: PRESS.escape },
        ];
      }
      const firstState = filterChoiceState(state.draft, first.group.key, first.choice.id);
      return [
        {
          key: "Enter",
          label: firstState === "off" ? `pick ${first.choice.label}` : "show results",
          press: PRESS.enter,
        },
        { key: downKey, label: "matches" },
        { key: "Esc", label: "clear", press: PRESS.escape },
      ];
    }

    const focused = matches[state.matchIndex];
    if (!focused) return [{ key: "Esc", label: "clear", press: PRESS.escape }];
    if (focused.kind === "narrow") {
      return [
        { key: "Enter", label: "narrow results", press: PRESS.enter },
        { key: "Esc", label: "clear", press: PRESS.escape },
      ];
    }
    const current = filterChoiceState(state.draft, focused.group.key, focused.choice.id);
    return [
      { key: "Enter", label: "show results", press: PRESS.enter },
      {
        key: "Space",
        label: spaceActionLabel(current, focused.group.canExclude),
        press: PRESS.space,
      },
      { key: "Esc", label: "clear", press: PRESS.escape },
    ];
  }

  const group = groups[state.groupIndex];
  const groupHasValue = group ? groupSummary(state.draft, group).length > 0 : false;

  if (!wide && state.pane === "groups") {
    const onShowResults = state.groupIndex >= groups.length;
    return [
      { key: "Enter", label: onShowResults ? "show results" : "open", press: PRESS.enter },
      { key: "Esc", label: "close", press: PRESS.escape },
      ...saveHint,
      ...(!onShowResults && groupHasValue ? [{ key: "Backspace", label: "clear group" }] : []),
      ...(hasAnyFilter ? [{ key: "Ctrl+U", label: "clear all", press: "\x15" }] : []),
    ];
  }

  if (state.pane === "choices" && group) {
    const choice = group.choices[state.choiceIndex];
    const current = choice ? filterChoiceState(state.draft, group.key, choice.id) : "off";
    return [
      { key: "Enter", label: "show results", press: PRESS.enter },
      ...(choice
        ? [
            {
              key: "Space",
              label: spaceActionLabel(current, group.canExclude),
              press: PRESS.space,
            },
          ]
        : []),
      { key: "Esc", label: "close", press: PRESS.escape },
      ...saveHint,
      ...(groups.length > 1 ? [{ key: leftKey, label: wide ? "groups" : "back" }] : []),
      ...(groupHasValue ? [{ key: "Backspace", label: "clear group" }] : []),
      ...(hasAnyFilter ? [{ key: "Ctrl+U", label: "clear all", press: "\x15" }] : []),
    ];
  }

  return [
    { key: "Enter", label: "show results", press: PRESS.enter },
    { key: "Esc", label: "close", press: PRESS.escape },
    ...saveHint,
    ...(group ? [{ key: rightKey, label: "choices" }] : []),
    ...(groupHasValue ? [{ key: "Backspace", label: "clear group" }] : []),
    ...(hasAnyFilter ? [{ key: "Ctrl+U", label: "clear all", press: "\x15" }] : []),
  ];
}
