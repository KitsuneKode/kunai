import { canonicalGenre, filterGroupsFor, type FilterLane } from "@/domain/search/filter-catalog";
import type {
  FilterState,
  FilterStateKey,
  SearchIntent,
  SearchIntentMode,
} from "@/domain/search/SearchIntent";
import { filterStateToSearchIntent } from "@/domain/search/SearchIntent";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";
import type { SearchFilterEvidence } from "@/services/search/SearchRoutingService";
import { isJsonNumber } from "@kunai/types";

export type FilterCase = {
  readonly id: string;
  readonly description: string;
  readonly sessionMode: SearchIntentMode;
  readonly queryText: string;
  readonly expectMixedMedia?: boolean;
};

export type CatalogDetailRecord = {
  readonly catalog: "tmdb" | "anilist";
  readonly id: string;
  readonly mediaType: "movie" | "series" | "anime";
  readonly title: string;
  readonly genres: readonly string[];
  readonly year: number | null;
  readonly releaseDate: string | null;
  readonly rating: number | null;
  readonly popularity: number | null;
  readonly origin: string | null;
  readonly runtimeMinutes: number | null;
  readonly status: string | null;
  readonly fetchedAt: string;
};

export type TitleViolation = {
  readonly id: string;
  readonly title: string;
  readonly reasons: readonly string[];
};

export type FilterCaseResult = {
  readonly id: string;
  readonly description: string;
  readonly queryText: string;
  readonly sourceId: string;
  readonly strategy: string;
  readonly count: number;
  readonly checkedCount: number;
  readonly unverifiableTitles: readonly string[];
  readonly brokenTitles: readonly TitleViolation[];
  readonly orderViolations: readonly { readonly title: string; readonly reason: string }[];
  readonly unreleasedTitles: readonly string[];
  readonly mixedMediaNote: string | null;
  readonly droppedEvidence: readonly string[];
  readonly unsupportedEvidence: readonly string[];
  readonly upstreamEvidence: readonly string[];
  readonly localEvidence: readonly string[];
  readonly error?: string;
};

/**
 * Filter cases covering every requirement in the live check brief:
 * films & series, films only, series only, anime, typed text and empty text,
 * single/double/excluded genres, single year/decade/open range, rating, origin,
 * length, airing/finished, all orders, and 3-5 filters combined.
 */
export const FILTER_CASES: readonly FilterCase[] = [
  {
    id: "screen:mixed-popular",
    description: "Films and series, no text, popular order",
    sessionMode: "series",
    queryText: "sort:popular",
    expectMixedMedia: true,
  },
  {
    id: "screen:text-filter",
    description: "Film with typed text, genre, and rating",
    sessionMode: "series",
    queryText: "star type:movie genre:science-fiction rating:7",
  },
  {
    id: "screen:movie-genre",
    description: "Films only, single genre (action)",
    sessionMode: "series",
    queryText: "type:movie genre:action",
  },
  {
    id: "screen:series-crime-ko",
    description: "Series only, crime, Korean origin",
    sessionMode: "series",
    queryText: "type:series genre:crime origin:ko",
  },
  {
    id: "screen:movie-two-genres",
    description: "Films only, two genres (action + comedy)",
    sessionMode: "series",
    queryText: "type:movie genre:action,comedy",
  },
  {
    id: "screen:movie-exclude-genre",
    description: "Films only, action excluding science-fiction",
    sessionMode: "series",
    queryText: "type:movie genre:action,-science-fiction",
  },
  {
    id: "screen:movie-year-single",
    description: "Films only, single year (2024)",
    sessionMode: "series",
    queryText: "type:movie year:2024",
  },
  {
    id: "screen:movie-year-decade",
    description: "Films only, decade (1990s)",
    sessionMode: "series",
    queryText: "type:movie year:1990..1999",
  },
  {
    id: "screen:movie-year-open",
    description: "Films only, open range (before 1990)",
    sessionMode: "series",
    queryText: "type:movie year:..1989",
  },
  {
    id: "screen:movie-length",
    description: "Films only, under 90 minutes",
    sessionMode: "series",
    queryText: "type:movie length:90",
  },
  {
    id: "screen:movie-rating-sort",
    description: "Films only, rating 8+, best rated order",
    sessionMode: "series",
    queryText: "type:movie rating:8 sort:rating",
  },
  {
    id: "screen:movie-sort-recent",
    description: "Films only, newest first (no unreleased)",
    sessionMode: "series",
    queryText: "type:movie sort:recent",
  },
  {
    id: "screen:movie-combo",
    description: "Films only, 5 filters combined",
    sessionMode: "series",
    queryText: "type:movie genre:action,-horror year:2010..2019 rating:7 length:120",
  },
  {
    id: "anime:popular",
    description: "Anime, no text, popular order",
    sessionMode: "anime",
    queryText: "sort:popular",
  },
  {
    id: "anime:text-filter",
    description: "Anime with typed text, genre, and rating",
    sessionMode: "anime",
    queryText: "naruto genre:action rating:7",
  },
  {
    id: "anime:genre-action",
    description: "Anime, single genre (action)",
    sessionMode: "anime",
    queryText: "genre:action",
  },
  {
    id: "anime:genre-scifi",
    description: "Anime, single genre (science-fiction / Sci-Fi)",
    sessionMode: "anime",
    queryText: "genre:science-fiction",
  },
  {
    id: "anime:two-genres",
    description: "Anime, two genres (action + fantasy)",
    sessionMode: "anime",
    queryText: "genre:action,fantasy",
  },
  {
    id: "anime:exclude-genre",
    description: "Anime, action excluding comedy",
    sessionMode: "anime",
    queryText: "genre:action,-comedy",
  },
  {
    id: "anime:year-single",
    description: "Anime, single year (2024)",
    sessionMode: "anime",
    queryText: "year:2024",
  },
  {
    id: "anime:year-decade",
    description: "Anime, decade (2010s)",
    sessionMode: "anime",
    queryText: "year:2010..2019",
  },
  {
    id: "anime:year-open",
    description: "Anime, open range (2020 or later)",
    sessionMode: "anime",
    queryText: "year:2020..",
  },
  {
    id: "anime:rating",
    description: "Anime, rating 8+",
    sessionMode: "anime",
    queryText: "rating:8",
  },
  {
    id: "anime:status-airing",
    description: "Anime, airing now",
    sessionMode: "anime",
    queryText: "status:airing",
  },
  {
    id: "anime:status-finished",
    description: "Anime, finished airing",
    sessionMode: "anime",
    queryText: "status:finished",
  },
  {
    id: "anime:sort-rating",
    description: "Anime, best rated first",
    sessionMode: "anime",
    queryText: "sort:rating",
  },
  {
    id: "anime:sort-recent",
    description: "Anime, newest first (no unreleased)",
    sessionMode: "anime",
    queryText: "sort:recent",
  },
  {
    id: "anime:combo",
    description: "Anime, 5 filters combined",
    sessionMode: "anime",
    queryText: "genre:action,-comedy year:2015.. rating:7 status:finished sort:rating",
  },
];

export type FilterCaseIntent = {
  readonly state: FilterState;
  readonly intent: SearchIntent;
  readonly parseErrors: readonly string[];
};

export function buildIntentForCase(filterCase: FilterCase): FilterCaseIntent {
  const parsed = parseSearchIntentText(filterCase.queryText);
  return {
    state: parsed.filterState,
    intent: filterStateToSearchIntent(parsed.filterState, filterCase.sessionMode),
    parseErrors: parsed.errors.map((err) => `${err.key}:${err.value} (${err.reason})`),
  };
}

/**
 * Accept either the current label format ("genre action", "genre not horror",
 * "rating >= 8") or future key format ("genres", "withoutGenres", "minRating").
 */
const EVIDENCE_MATCHERS = {
  mode: (entry) => entry === "mode" || entry.startsWith("mode "),
  type: (entry) => entry === "type" || entry.startsWith("type "),
  genres: (entry) =>
    entry === "genres" ||
    entry === "genre" ||
    (entry.startsWith("genre ") && !entry.startsWith("genre not ")),
  withoutGenres: (entry) =>
    entry === "withoutGenres" || entry === "genres" || entry.startsWith("genre not "),
  origin: (entry) => entry === "origin" || entry.startsWith("origin "),
  maxMinutes: (entry) =>
    entry === "maxMinutes" || entry === "length" || entry.startsWith("length "),
  status: (entry) => entry === "status" || entry.startsWith("status "),
  year: (entry) => entry === "year" || entry.startsWith("year "),
  minRating: (entry) => entry === "minRating" || entry === "rating" || entry.startsWith("rating "),
  watched: (entry) => entry === "watched" || entry.startsWith("watched "),
  downloaded: (entry) => entry === "downloaded" || entry.startsWith("downloaded "),
  release: (entry) => entry === "release" || entry.startsWith("release "),
  audio: (entry) => entry === "audio" || entry.startsWith("audio "),
  subtitles: (entry) => entry === "subtitles" || entry.startsWith("subtitles "),
  provider: (entry) => entry === "provider" || entry.startsWith("provider "),
  sort: (entry) => entry === "sort" || entry.startsWith("sort "),
} satisfies Readonly<Record<FilterStateKey | "withoutGenres", (entry: string) => boolean>>;

export function findDroppedEvidence(
  intent: SearchIntent,
  evidence: SearchFilterEvidence,
): readonly string[] {
  const reported = [...evidence.upstream, ...evidence.local, ...evidence.unsupported];
  const asked: (keyof typeof EVIDENCE_MATCHERS)[] = [];
  const { filters } = intent;

  if (filters.type && filters.type !== "all") asked.push("type");
  if (filters.genres?.length) asked.push("genres");
  if (filters.withoutGenres?.length) asked.push("withoutGenres");
  if (filters.origin) asked.push("origin");
  if (filters.maxMinutes !== undefined) asked.push("maxMinutes");
  if (filters.status) asked.push("status");
  if (filters.year !== undefined) asked.push("year");
  if (filters.minRating !== undefined) asked.push("minRating");
  if (filters.watched && filters.watched !== "any") asked.push("watched");
  if (filters.downloaded !== undefined) asked.push("downloaded");
  if (filters.release) asked.push("release");
  if (filters.audio) asked.push("audio");
  if (filters.subtitles) asked.push("subtitles");
  if (filters.provider) asked.push("provider");
  if (intent.sort !== "relevance") asked.push("sort");

  return asked.filter((key) => !reported.some((entry) => EVIDENCE_MATCHERS[key](entry)));
}

const TMDB_UNRELEASED_STATUSES = new Set([
  "Rumored",
  "Planned",
  "In Production",
  "Post Production",
]);

export function mapTmdbGenreNameToCatalogIds(
  name: string,
  mediaType: "movie" | "series",
): readonly string[] {
  const lower = name.trim().toLowerCase();
  if (mediaType === "series") {
    if (lower === "action & adventure") return ["action", "adventure"];
    if (lower === "sci-fi & fantasy") return ["science-fiction", "fantasy"];
    if (lower === "war & politics") return ["war"];
  }
  return [canonicalGenre(lower)];
}

export function mapAniListGenreToCatalogId(name: string): string {
  const lower = name.trim().toLowerCase();
  if (lower === "sci-fi") return "science-fiction";
  return canonicalGenre(lower);
}

export function catalogGenreToAniListName(id: string): string {
  if (id === "science-fiction") return "Sci-Fi";
  return id
    .split("-")
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join(" ");
}

export function catalogGenresFor(
  lane: FilterLane,
  type: "movie" | "series" | undefined,
): readonly { readonly id: string; readonly label: string }[] {
  const group = filterGroupsFor({
    lane,
    type,
    year: new Date().getUTCFullYear(),
    downloads: false,
  }).find((entry) => entry.key === "genres");
  return group?.choices.map(({ id, label }) => ({ id, label })) ?? [];
}

export function validateDetailAgainstIntent(
  detail: CatalogDetailRecord,
  intent: SearchIntent,
): readonly string[] {
  const reasons: string[] = [];
  const { filters } = intent;

  if (filters.type && filters.type !== "all" && detail.mediaType !== "anime") {
    if (detail.mediaType !== filters.type) {
      reasons.push(`type=${detail.mediaType} (want ${filters.type})`);
    }
  }

  if (filters.genres?.length) {
    const have = new Set(detail.genres.map(canonicalGenre));
    for (const wanted of filters.genres) {
      const canonical = canonicalGenre(wanted);
      if (!have.has(canonical)) {
        reasons.push(`missing genre ${canonical} (has [${[...have].join(",")}])`);
      }
    }
  }

  if (filters.withoutGenres?.length) {
    const have = new Set(detail.genres.map(canonicalGenre));
    for (const ruled of filters.withoutGenres) {
      const canonical = canonicalGenre(ruled);
      if (have.has(canonical)) {
        reasons.push(`has excluded genre ${canonical}`);
      }
    }
  }

  if (filters.year !== undefined) {
    if (detail.year === null) {
      reasons.push("missing year");
    } else if (isJsonNumber(filters.year)) {
      if (detail.year !== filters.year) {
        reasons.push(`year=${detail.year} (want ${filters.year})`);
      }
    } else {
      if (filters.year.from !== undefined && detail.year < filters.year.from) {
        reasons.push(`year=${detail.year} (< ${filters.year.from})`);
      }
      if (filters.year.to !== undefined && detail.year > filters.year.to) {
        reasons.push(`year=${detail.year} (> ${filters.year.to})`);
      }
    }
  }

  if (filters.minRating !== undefined) {
    if (detail.rating === null) {
      reasons.push("missing rating");
    } else if (detail.rating < filters.minRating) {
      reasons.push(`rating=${detail.rating.toFixed(1)} (< ${filters.minRating})`);
    }
  }

  if (filters.origin) {
    if (!detail.origin) {
      reasons.push("missing origin");
    } else if (detail.origin.toLowerCase() !== filters.origin.toLowerCase()) {
      reasons.push(`origin=${detail.origin} (want ${filters.origin})`);
    }
  }

  if (filters.maxMinutes !== undefined && detail.mediaType === "movie") {
    if (detail.runtimeMinutes === null || detail.runtimeMinutes <= 0) {
      reasons.push("missing runtime");
    } else if (detail.runtimeMinutes > filters.maxMinutes) {
      reasons.push(`runtime=${detail.runtimeMinutes}m (> ${filters.maxMinutes}m)`);
    }
  }

  if (filters.status && detail.mediaType === "anime") {
    const expected = filters.status === "airing" ? "RELEASING" : "FINISHED";
    if (detail.status !== expected) {
      reasons.push(`status=${detail.status ?? "unknown"} (want ${expected})`);
    }
  }

  return reasons;
}

export type OrderAndUnreleasedCheck = {
  readonly orderViolations: readonly { readonly title: string; readonly reason: string }[];
  readonly unreleasedTitles: readonly string[];
};

export function checkOrderAndUnreleased(
  details: readonly CatalogDetailRecord[],
  sort: SearchIntent["sort"],
  todayIso: string,
): OrderAndUnreleasedCheck {
  const orderViolations: { title: string; reason: string }[] = [];
  const unreleasedTitles: string[] = [];

  if (sort === "recent") {
    for (const detail of details) {
      const future = detail.releaseDate !== null && detail.releaseDate > todayIso;
      const tmdbUnreleased =
        detail.catalog === "tmdb" &&
        detail.status !== null &&
        TMDB_UNRELEASED_STATUSES.has(detail.status);
      const anilistUnreleased =
        detail.catalog === "anilist" && detail.status === "NOT_YET_RELEASED";
      if (future || tmdbUnreleased || anilistUnreleased) {
        unreleasedTitles.push(
          `${detail.title} (${detail.releaseDate ?? "no date"}${detail.status ? `, ${detail.status}` : ""})`,
        );
      }
    }
  }

  if (sort === "rating" || sort === "popular" || sort === "recent") {
    // Popularity counts films and series on different scales, so each keeps its own order.
    const runs =
      sort === "popular"
        ? [...Map.groupBy(details, (detail) => detail.mediaType).values()]
        : [details];
    for (const run of runs) {
      let previous: CatalogDetailRecord | null = null;
      for (const current of run) {
        if (previous) {
          if (sort === "rating") {
            const prevVal = previous.rating ?? -1;
            const currVal = current.rating ?? -1;
            // TMDB discover and detail endpoints can drift slightly on live vote_average.
            const tolerance = current.catalog === "tmdb" ? 0.05 : 0.01;
            if (currVal > prevVal + tolerance) {
              orderViolations.push({
                title: current.title,
                reason: `rating ${currVal.toFixed(2)} > previous ${previous.title} (${prevVal.toFixed(2)})`,
              });
            }
          } else if (sort === "popular") {
            const prevVal = previous.popularity ?? -1;
            const currVal = current.popularity ?? -1;
            // Allow small drift on live TMDB popularity between discover and detail calls.
            const tolerance = current.catalog === "tmdb" ? Math.max(0.5, prevVal * 0.02) : 0;
            if (currVal > prevVal + tolerance) {
              orderViolations.push({
                title: current.title,
                reason: `popularity ${currVal.toFixed(1)} > previous ${previous.title} (${prevVal.toFixed(1)})`,
              });
            }
          } else if (sort === "recent") {
            const prevKey = previous.releaseDate ?? (previous.year ? `${previous.year}-00-00` : "");
            const currKey = current.releaseDate ?? (current.year ? `${current.year}-00-00` : "");
            if (currKey && prevKey && currKey > prevKey) {
              orderViolations.push({
                title: current.title,
                reason: `date ${currKey} > previous ${previous.title} (${prevKey})`,
              });
            } else if (currKey && !prevKey) {
              orderViolations.push({
                title: current.title,
                reason: `dated ${currKey} after undated ${previous.title}`,
              });
            }
          }
        }
        previous = current;
      }
    }
  }

  return { orderViolations, unreleasedTitles };
}

export function formatCasesTable(results: readonly FilterCaseResult[]): string {
  const header = [
    "| Case | Query | Source | Titles | Checked | Broken | Order | Unreleased | Dropped evidence | Notes |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |",
  ];
  const rows = results.map((row) => {
    const brokenLabel =
      row.brokenTitles.length === 0
        ? "0"
        : `${row.brokenTitles.length}: ${row.brokenTitles
            .slice(0, 3)
            .map((t) => `${t.title}`)
            .join(", ")}${row.brokenTitles.length > 3 ? ", ..." : ""}`;
    const droppedLabel = row.droppedEvidence.length ? row.droppedEvidence.join(", ") : "-";
    const notes: string[] = [];
    if (row.error) notes.push(`ERROR: ${row.error}`);
    if (row.mixedMediaNote) notes.push(row.mixedMediaNote);
    if (row.unverifiableTitles.length > 0) {
      notes.push(`${row.unverifiableTitles.length} unverifiable`);
    }
    if (row.unsupportedEvidence.length > 0) {
      notes.push(`unsupported: ${row.unsupportedEvidence.join("; ")}`);
    }
    const clean = (s: string) => s.replaceAll("|", "/").replaceAll("\n", " ");
    return `| ${clean(row.id)} | \`${clean(row.queryText)}\` | ${clean(row.sourceId)} | ${row.count} | ${row.checkedCount} | ${clean(brokenLabel)} | ${row.orderViolations.length} | ${row.unreleasedTitles.length} | ${clean(droppedLabel)} | ${clean(notes.join("; ") || "-")} |`;
  });
  return [...header, ...rows].join("\n");
}
