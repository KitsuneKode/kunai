import type { ShellMode } from "@/domain/types";
import { isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

import {
  canonicalGenre,
  filterGroupsFor,
  filterWordsFor,
  type FilterChoice,
  type FilterLane,
} from "./filter-catalog";
import { normalizeFilterState, type FilterState } from "./SearchIntent";
import { parseSearchIntentText } from "./SearchIntentParser";

export type CategorySectionId = "start" | "yours" | "genre" | "decade" | "type";

export type Category = {
  readonly id: string;
  readonly name: string;
  /** Filter text passed straight into the normal search box. */
  readonly query: string;
  readonly state: FilterState;
  readonly lane: FilterLane;
  readonly section: CategorySectionId;
  /** Short plain words describing what the category filters for. */
  readonly detail?: string;
  /** Extra words that match this category when typing to find. */
  readonly aliases?: readonly string[];
  /** Present only for user-saved filters. */
  readonly savedId?: string;
};

export type CategorySection = {
  readonly id: CategorySectionId;
  readonly label: string;
  readonly items: readonly Category[];
};

export type SavedFilter = {
  readonly id: string;
  readonly name: string;
  readonly query: string;
  readonly lane: FilterLane;
  readonly createdAt: string;
};

type StarterDef = {
  readonly id: string;
  readonly name: string;
  readonly query: string;
  readonly aliases?: readonly string[];
};

type MutableCategory = { -readonly [K in keyof Category]: Category[K] };

const VALID_LANES: readonly FilterLane[] = ["screen", "anime", "youtube"];
const MAX_SAVED_FILTERS = 100;

export function laneForMode(mode: ShellMode): FilterLane {
  if (mode === "anime") return "anime";
  if (mode === "youtube") return "youtube";
  return "screen";
}

export function modeForLane(lane: FilterLane): ShellMode {
  if (lane === "anime") return "anime";
  if (lane === "youtube") return "youtube";
  return "series";
}

/** Curated starter categories per lane, defined purely as filter text. */
export function starterDefinitionsFor(lane: FilterLane, year: number): readonly StarterDef[] {
  if (lane === "screen") {
    return [
      {
        id: "start:loved-films",
        name: "Loved films",
        query: "type:movie rating:8 sort:rating",
        aliases: ["best", "top", "movies", "classic"],
      },
      {
        id: "start:top-series",
        name: "Top series",
        query: "type:series rating:8 sort:rating",
        aliases: ["best", "shows", "tv"],
      },
      {
        id: "start:short-films",
        name: "Short films",
        query: "type:movie length:90 rating:7",
        aliases: ["quick", "under 90", "movies"],
      },
      {
        id: "start:korean-dramas",
        name: "Korean dramas",
        query: "type:series origin:ko genre:drama",
        aliases: ["kdrama", "k-drama", "korea"],
      },
      {
        id: "start:hindi-films",
        name: "Hindi films",
        query: "type:movie origin:hi",
        aliases: ["bollywood", "india", "movies"],
      },
      {
        id: "start:nineties-films",
        name: "Nineties films",
        query: "type:movie year:1990..1999",
        aliases: ["90s", "1990s", "movies"],
      },
      {
        id: "start:family-night",
        name: "Family night",
        query: "genre:family,-horror",
        aliases: ["kids", "safe", "all ages"],
      },
      {
        id: "start:new-this-year",
        name: "New this year",
        query: `year:${year} sort:popular`,
        aliases: ["recent", "latest", String(year)],
      },
    ];
  }

  if (lane === "anime") {
    return [
      {
        id: "start:airing-now",
        name: "Airing now",
        query: "status:airing sort:popular",
        aliases: ["ongoing", "current", "seasonal"],
      },
      {
        id: "start:finished-and-loved",
        name: "Finished and loved",
        query: "status:finished rating:8 sort:rating",
        aliases: ["complete", "ended", "best", "top"],
      },
      {
        id: "start:anime-films",
        name: "Anime films",
        query: "type:movie sort:rating",
        aliases: ["movies", "film"],
      },
      {
        id: "start:slice-of-life",
        name: "Slice of life",
        query: "genre:slice-of-life sort:popular",
        aliases: ["cozy", "calm", "everyday"],
      },
      {
        id: "start:sports",
        name: "Sports",
        query: "genre:sports sort:popular",
        aliases: ["tournament", "team"],
      },
      {
        id: "start:new-this-year",
        name: "New this year",
        query: `year:${year} sort:popular`,
        aliases: ["recent", "latest", String(year)],
      },
      {
        id: "start:mystery",
        name: "Mystery",
        query: "genre:mystery rating:7",
        aliases: ["detective", "whodunit"],
      },
      {
        id: "start:light-comedy",
        name: "Light comedy",
        query: "genre:comedy,slice-of-life",
        aliases: ["funny", "cozy", "laugh"],
      },
    ];
  }

  return [];
}

function wordsSummary(state: FilterState): string | undefined {
  const words = filterWordsFor(state).map((word) => word.label);
  return words.length > 0 ? words.join(", ") : undefined;
}

function categoryFromQuery(input: {
  readonly id: string;
  readonly name: string;
  readonly query: string;
  readonly lane: FilterLane;
  readonly section: CategorySectionId;
  readonly aliases?: readonly string[];
  readonly savedId?: string;
  readonly includeDetail?: boolean;
}): Category {
  const parsed = parseSearchIntentText(input.query);
  const state = normalizeFilterState(parsed.filterState);
  const category: MutableCategory = {
    id: input.id,
    name: input.name,
    query: input.query.trim(),
    state,
    lane: input.lane,
    section: input.section,
  };
  if (input.includeDetail !== false) category.detail = wordsSummary(state);
  if (input.aliases?.length) category.aliases = input.aliases;
  if (input.savedId) category.savedId = input.savedId;
  return category;
}

function choiceCategory(
  lane: FilterLane,
  section: "genre" | "decade" | "type",
  key: "genres" | "year" | "type",
  choice: FilterChoice,
): Category {
  const token = key === "genres" ? `genre:${choice.id}` : `${key}:${choice.id}`;
  return categoryFromQuery({
    id: `${section}:${lane}:${choice.id}`,
    name: choice.label,
    query: token,
    lane,
    section,
    aliases: choice.aliases,
    includeDetail: false,
  });
}

/**
 * All category sections for a lane. Genres, decades and YouTube types come
 * straight from `filterGroupsFor`, never a second list.
 */
export function buildCategorySections(input: {
  readonly lane: FilterLane;
  readonly year: number;
  readonly savedFilters?: readonly SavedFilter[];
}): readonly CategorySection[] {
  const { lane, year, savedFilters = [] } = input;
  const groups = filterGroupsFor({ lane, year, downloads: false });

  const sections: CategorySection[] = [];

  const starters = starterDefinitionsFor(lane, year).map((def) =>
    categoryFromQuery({
      id: def.id,
      name: def.name,
      query: def.query,
      lane,
      section: "start",
      aliases: def.aliases,
    }),
  );
  if (starters.length > 0) {
    sections.push({ id: "start", label: "Good places to start", items: starters });
  }

  const yours = savedFilters
    .filter((entry) => entry.lane === lane)
    .map((entry) =>
      categoryFromQuery({
        id: `yours:${entry.id}`,
        name: entry.name,
        query: entry.query,
        lane,
        section: "yours",
        savedId: entry.id,
      }),
    );
  if (yours.length > 0) {
    sections.push({ id: "yours", label: "Yours", items: yours });
  }

  if (lane === "youtube") {
    const typeGroup = groups.find((group) => group.key === "type");
    const items = (typeGroup?.choices ?? []).map((choice) =>
      choiceCategory(lane, "type", "type", choice),
    );
    if (items.length) sections.push({ id: "type", label: "Types", items });
    return sections;
  }

  const genreGroup = groups.find((group) => group.key === "genres");
  if (genreGroup && genreGroup.choices.length > 0) {
    sections.push({
      id: "genre",
      label: "Genres",
      items: genreGroup.choices.map((choice) => choiceCategory(lane, "genre", "genres", choice)),
    });
  }

  const yearGroup = groups.find((group) => group.key === "year");
  const decades = (yearGroup?.choices ?? []).filter((choice) => choice.id.includes(".."));
  if (decades.length > 0) {
    sections.push({
      id: "decade",
      label: "Decades",
      items: decades.map((choice) => choiceCategory(lane, "decade", "year", choice)),
    });
  }

  return sections;
}

/** Narrow sections by matching name, filter words, or aliases. */
export function filterCategorySections(
  sections: readonly CategorySection[],
  query: string,
): readonly CategorySection[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return sections;
  const words = needle.split(/\s+/).filter(Boolean);
  const canon = canonicalGenre(needle);

  const matches = (category: Category): boolean => {
    const haystack = [
      category.name,
      category.detail ?? "",
      category.query,
      ...(category.aliases ?? []),
    ]
      .join(" ")
      .toLowerCase();
    return (
      words.every((word) => haystack.includes(word)) ||
      (category.section === "genre" && category.state.genres.includes(canon))
    );
  };

  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter(matches),
    }))
    .filter((section) => section.items.length > 0);
}

/** Pick one category at random from the given sections. */
export function pickRandomCategory(
  sections: readonly CategorySection[],
  random: () => number = Math.random,
): Category | null {
  const all = sections.flatMap((section) => section.items);
  if (all.length === 0) return null;
  const index = Math.min(all.length - 1, Math.max(0, Math.floor(random() * all.length)));
  return all[index] ?? null;
}

/** True when a search box string carries at least one valid filter. */
export function canSaveFilterQuery(query: string): boolean {
  const parsed = parseSearchIntentText(query);
  return filterWordsFor(parsed.filterState).length > 0;
}

/** Default name offered by `/save-filter`: the active filter words. */
export function savedFilterDefaultName(query: string): string {
  const parsed = parseSearchIntentText(query);
  const words = filterWordsFor(parsed.filterState).map((word) => word.label);
  const base = parsed.query.trim();
  const parts = base ? [base, ...words] : words;
  return parts.join(", ");
}

function findValidLane(value: JsonValue | undefined): FilterLane | undefined {
  if (!isJsonString(value)) return undefined;
  return VALID_LANES.find((candidate) => candidate === value);
}

/**
 * Validate saved filters loaded from disk. Broken entries are skipped quietly
 * so a damaged or hand-edited file never crashes the app.
 */
export function parseSavedFilters(raw: JsonValue): readonly SavedFilter[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const valid: SavedFilter[] = [];
  for (const item of raw) {
    if (!isJsonObject(item)) continue;
    const { id, name, query, lane, createdAt } = item;
    if (!isJsonString(id) || !id.trim() || seen.has(id)) continue;
    if (!isJsonString(name) || !name.trim()) continue;
    if (!isJsonString(query) || !query.trim()) continue;
    const validLane = findValidLane(lane);
    if (!validLane) continue;
    const parsed = parseSearchIntentText(query);
    if (parsed.errors.length > 0 || filterWordsFor(parsed.filterState).length === 0) continue;
    seen.add(id);
    valid.push({
      id: id.trim(),
      name: name.trim(),
      query: query.trim(),
      lane: validLane,
      createdAt:
        isJsonString(createdAt) && createdAt.trim() ? createdAt : new Date(0).toISOString(),
    });
    if (valid.length >= MAX_SAVED_FILTERS) break;
  }
  return valid;
}
