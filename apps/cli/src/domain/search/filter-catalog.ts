import { clearFilterStateKey, normalizeFilterState } from "./SearchIntent";
import type { FilterState, FilterStateKey, SearchIntentTypeFilter } from "./SearchIntent";

/** Which catalog answers: TMDB for films and series, AniList for anime, YouTube. */
export type FilterLane = "screen" | "anime" | "youtube";

export type FilterChoice = {
  readonly id: string;
  readonly label: string;
  /** Other words a person might type to find this choice. */
  readonly aliases?: readonly string[];
};

export type FilterGroup = {
  readonly key: FilterStateKey;
  readonly label: string;
  /** "many" choices all have to match: Action and Comedy means both. */
  readonly pick: "one" | "many";
  /** A choice can also be ruled out ("not Horror"). */
  readonly canExclude: boolean;
  readonly choices: readonly FilterChoice[];
};

export type FilterChoiceState = "on" | "not" | "off";

export type FilterWord = {
  readonly key: FilterStateKey;
  readonly label: string;
};

type GenreRow = {
  readonly id: string;
  readonly label: string;
  readonly on: readonly ("movie" | "series" | "anime")[];
  readonly aliases?: readonly string[];
};

/** Only genres the lane's catalog files titles under, so no choice is a dead end. */
const GENRES: readonly GenreRow[] = [
  { id: "action", label: "Action", on: ["movie", "series", "anime"] },
  { id: "adventure", label: "Adventure", on: ["movie", "series", "anime"] },
  { id: "animation", label: "Animation", on: ["movie", "series"], aliases: ["cartoon"] },
  { id: "comedy", label: "Comedy", on: ["movie", "series", "anime"], aliases: ["funny"] },
  { id: "crime", label: "Crime", on: ["movie", "series"] },
  { id: "documentary", label: "Documentary", on: ["movie", "series"] },
  { id: "drama", label: "Drama", on: ["movie", "series", "anime"] },
  { id: "family", label: "Family", on: ["movie", "series"] },
  { id: "fantasy", label: "Fantasy", on: ["movie", "series", "anime"], aliases: ["magic"] },
  { id: "history", label: "History", on: ["movie"] },
  { id: "horror", label: "Horror", on: ["movie", "anime"], aliases: ["scary"] },
  { id: "kids", label: "Kids", on: ["series"], aliases: ["children"] },
  { id: "mahou-shoujo", label: "Magical girl", on: ["anime"], aliases: ["mahou shoujo"] },
  { id: "mecha", label: "Mecha", on: ["anime"], aliases: ["robots"] },
  { id: "music", label: "Music", on: ["movie", "anime"] },
  { id: "mystery", label: "Mystery", on: ["movie", "series", "anime"] },
  { id: "psychological", label: "Psychological", on: ["anime"] },
  { id: "reality", label: "Reality", on: ["series"] },
  { id: "romance", label: "Romance", on: ["movie", "anime"], aliases: ["love"] },
  {
    id: "science-fiction",
    label: "Science fiction",
    on: ["movie", "series", "anime"],
    aliases: ["sci-fi", "scifi", "space"],
  },
  { id: "slice-of-life", label: "Slice of life", on: ["anime"] },
  { id: "sports", label: "Sports", on: ["anime"] },
  { id: "supernatural", label: "Supernatural", on: ["anime"] },
  { id: "thriller", label: "Thriller", on: ["movie", "anime"] },
  { id: "war", label: "War", on: ["movie", "series"] },
  { id: "western", label: "Western", on: ["movie", "series"] },
];

const GENRE_BY_WORD: ReadonlyMap<string, GenreRow> = new Map(
  GENRES.flatMap((genre) =>
    [genre.id, genre.label.toLowerCase(), ...(genre.aliases ?? [])].map(
      (word) => [word.replace(/\s+/g, "-"), genre] as const,
    ),
  ),
);

/** `sci-fi`, `Sci Fi` and `science-fiction` are one genre. Unknown words pass through. */
export function canonicalGenre(word: string): string {
  const slug = word.trim().toLowerCase().replace(/\s+/g, "-");
  return GENRE_BY_WORD.get(slug)?.id ?? slug;
}

/** Whether the catalog files anything of this type under the genre. */
export function genreExistsFor(genre: string, on: "movie" | "series" | "anime"): boolean {
  return GENRE_BY_WORD.get(canonicalGenre(genre))?.on.includes(on) ?? false;
}

const LANGUAGES: readonly FilterChoice[] = [
  { id: "en", label: "English" },
  { id: "ko", label: "Korean", aliases: ["korea", "k-drama", "kdrama"] },
  { id: "ja", label: "Japanese", aliases: ["japan"] },
  { id: "hi", label: "Hindi", aliases: ["india", "bollywood"] },
  { id: "ta", label: "Tamil", aliases: ["india"] },
  { id: "te", label: "Telugu", aliases: ["india"] },
  { id: "ml", label: "Malayalam", aliases: ["india"] },
  { id: "zh", label: "Chinese", aliases: ["china", "mandarin"] },
  { id: "es", label: "Spanish", aliases: ["spain", "mexico"] },
  { id: "fr", label: "French", aliases: ["france"] },
  { id: "de", label: "German", aliases: ["germany"] },
  { id: "it", label: "Italian", aliases: ["italy"] },
  { id: "tr", label: "Turkish", aliases: ["turkey"] },
  { id: "th", label: "Thai", aliases: ["thailand"] },
];

const RATINGS: readonly FilterChoice[] = [
  { id: "9", label: "9 and up" },
  { id: "8", label: "8 and up" },
  { id: "7", label: "7 and up" },
  { id: "6", label: "6 and up" },
];

const LENGTHS: readonly FilterChoice[] = [
  { id: "90", label: "Under 90 minutes", aliases: ["short"] },
  { id: "120", label: "Under 2 hours" },
];

const STATUSES: readonly FilterChoice[] = [
  { id: "airing", label: "Airing now", aliases: ["ongoing"] },
  { id: "finished", label: "Finished airing", aliases: ["complete", "ended"] },
];

const SORTS: readonly FilterChoice[] = [
  { id: "popular", label: "Most popular first" },
  { id: "rating", label: "Best rated first" },
  { id: "recent", label: "Newest first" },
];

const WATCHED: readonly FilterChoice[] = [
  { id: "unwatched", label: "Not started" },
  { id: "watching", label: "Started" },
  { id: "completed", label: "Finished" },
];

const SCREEN_TYPES: readonly FilterChoice[] = [
  { id: "movie", label: "Films", aliases: ["movies"] },
  { id: "series", label: "Series", aliases: ["shows", "tv"] },
];

const YOUTUBE_TYPES: readonly FilterChoice[] = [
  { id: "video", label: "Videos" },
  { id: "short", label: "Shorts" },
  { id: "playlist", label: "Playlists" },
  { id: "channel", label: "Channels" },
];

export type FilterCatalogContext = {
  readonly lane: FilterLane;
  readonly type?: SearchIntentTypeFilter;
  /** The year now. */
  readonly year: number;
  readonly downloads: boolean;
};

/** The groups the filter panel shows, in order, for this lane and type. */
export function filterGroupsFor(context: FilterCatalogContext): readonly FilterGroup[] {
  const { lane, type, year, downloads } = context;
  const one = (
    key: FilterStateKey,
    label: string,
    choices: readonly FilterChoice[],
  ): FilterGroup => ({ key, label, pick: "one", canExclude: false, choices });

  if (lane === "youtube") return [one("type", "Type", YOUTUBE_TYPES)];

  return [
    one("type", "Type", SCREEN_TYPES),
    {
      key: "genres",
      label: "Genre",
      pick: "many",
      canExclude: true,
      choices: genreChoices(lane, type),
    },
    one("year", "Year", yearChoices(year)),
    one("minRating", "Rating", RATINGS),
    ...(lane === "screen" ? [one("origin", "Language", LANGUAGES)] : []),
    ...(lane === "screen" && type === "movie" ? [one("maxMinutes", "Length", LENGTHS)] : []),
    ...(lane === "anime" ? [one("status", "Status", STATUSES)] : []),
    one("watched", "Watched", WATCHED),
    ...(downloads ? [one("downloaded", "Saved", [{ id: "true", label: "Downloaded" }])] : []),
    one("sort", "Order", SORTS),
  ];
}

function genreChoices(
  lane: FilterLane,
  type: SearchIntentTypeFilter | undefined,
): readonly FilterChoice[] {
  const on: readonly ("movie" | "series" | "anime")[] =
    lane === "anime"
      ? ["anime"]
      : type === "movie" || type === "series"
        ? [type]
        : ["movie", "series"];
  return GENRES.filter((genre) => genre.on.some((where) => on.includes(where)));
}

function yearChoices(year: number): readonly FilterChoice[] {
  const decade = Math.floor(year / 10) * 10;
  return [
    { id: String(year), label: String(year), aliases: ["this year"] },
    { id: String(year - 1), label: String(year - 1), aliases: ["last year"] },
    ...[0, 10, 20, 30, 40].map((back) => {
      const from = decade - back;
      return { id: `${from}..${from + 9}`, label: `${from}s` };
    }),
    { id: `..${decade - 41}`, label: `Before ${decade - 40}`, aliases: ["old", "classic"] },
  ];
}

export function filterChoiceState(
  state: FilterState,
  key: FilterStateKey,
  id: string,
): FilterChoiceState {
  if (key === "genres") {
    if (state.genres.map(canonicalGenre).includes(id)) return "on";
    return (state.withoutGenres ?? []).map(canonicalGenre).includes(id) ? "not" : "off";
  }
  return choiceId(state, key) === id ? "on" : "off";
}

/** Set one choice. "off" clears it; a single-pick group replaces what it had. */
export function setFilterChoice(
  state: FilterState,
  key: FilterStateKey,
  id: string,
  next: FilterChoiceState,
): FilterState {
  if (key === "genres") {
    const others = (genres: readonly string[] | undefined) =>
      (genres ?? []).map(canonicalGenre).filter((genre) => genre !== id);
    const genres = others(state.genres);
    const withoutGenres = others(state.withoutGenres);
    return normalizeFilterState({
      ...state,
      genres: next === "on" ? [...genres, id] : genres,
      withoutGenres: next === "not" ? [...withoutGenres, id] : withoutGenres,
    });
  }
  const cleared = clearFilterStateKey(state, key);
  if (next !== "on") return cleared;
  const value = choiceValue(key, id);
  return value ? normalizeFilterState({ ...cleared, ...value }) : cleared;
}

function choiceId(state: FilterState, key: FilterStateKey): string | null {
  if (key === "year") return yearToken(state.year);
  const value = state[key];
  return value === undefined ? null : String(value);
}

function choiceValue(key: FilterStateKey, id: string): Partial<FilterState> | null {
  if (key === "year") {
    const year = parseYearToken(id);
    return year ? { year } : null;
  }
  if (key === "minRating" || key === "maxMinutes") return { [key]: Number(id) };
  if (key === "downloaded") return { downloaded: id === "true" };
  return { [key]: id };
}

/** `2024`, `1990s`, `1990..1999`, `2010..` and `..1989`. */
export function parseYearToken(value: string): FilterState["year"] | null {
  if (/^\d{4}$/.test(value)) return Number(value);
  const decade = /^(\d{3})0s$/.exec(value);
  if (decade) return { from: Number(`${decade[1]}0`), to: Number(`${decade[1]}9`) };
  const range = /^(\d{4})?\.\.(\d{4})?$/.exec(value);
  if (!range || (!range[1] && !range[2])) return null;
  const from = range[1] ? Number(range[1]) : undefined;
  const to = range[2] ? Number(range[2]) : undefined;
  if (from !== undefined && to !== undefined) {
    return { from: Math.min(from, to), to: Math.max(from, to) };
  }
  return from === undefined ? { to } : { from };
}

export function yearToken(year: FilterState["year"]): string | null {
  if (year === undefined) return null;
  return typeof year === "number" ? String(year) : `${year.from ?? ""}..${year.to ?? ""}`;
}

/** The filters in force, in the words the panel uses. */
export function filterWordsFor(state: FilterState): readonly FilterWord[] {
  const words: FilterWord[] = [];
  const say = (key: FilterStateKey, label: string | undefined) => {
    if (label) words.push({ key, label });
  };
  const named = (choices: readonly FilterChoice[], id: string | undefined) =>
    id === undefined ? undefined : (choices.find((choice) => choice.id === id)?.label ?? id);

  if (state.mode && state.mode !== "all") say("mode", MODE_WORDS[state.mode]);
  if (state.type !== "all") say("type", named([...SCREEN_TYPES, ...YOUTUBE_TYPES], state.type));
  for (const genre of state.genres) say("genres", genreLabel(genre));
  for (const genre of state.withoutGenres ?? []) say("genres", `not ${genreLabel(genre)}`);
  say("year", yearWords(state.year));
  if (state.minRating !== undefined) say("minRating", `${state.minRating} and up`);
  say("origin", named(LANGUAGES, state.origin));
  if (state.maxMinutes !== undefined) {
    say(
      "maxMinutes",
      named(LENGTHS, String(state.maxMinutes)) === String(state.maxMinutes)
        ? `Under ${state.maxMinutes} minutes`
        : named(LENGTHS, String(state.maxMinutes)),
    );
  }
  say("status", named(STATUSES, state.status));
  if (state.watched !== "any") say("watched", named(WATCHED, state.watched));
  if (state.downloaded !== undefined) {
    say("downloaded", state.downloaded ? "Downloaded" : "Not downloaded");
  }
  say("release", state.release ? RELEASE_WORDS[state.release] : undefined);
  if (state.audio) say("audio", `${state.audio} audio`);
  if (state.subtitles) say("subtitles", `${state.subtitles} subtitles`);
  if (state.provider) say("provider", `from ${state.provider}`);
  if (state.sort === "progress") say("sort", "By progress");
  else if (state.sort !== "relevance") say("sort", named(SORTS, state.sort));
  return words;
}

const MODE_WORDS = {
  anime: "Anime",
  series: "Films and series",
  movie: "Films",
  youtube: "YouTube",
} as const;

const RELEASE_WORDS = {
  today: "Out today",
  "this-week": "Out this week",
  upcoming: "Not out yet",
} as const;

function genreLabel(genre: string): string {
  return GENRE_BY_WORD.get(canonicalGenre(genre))?.label ?? genre;
}

function yearWords(year: FilterState["year"]): string | undefined {
  if (year === undefined || typeof year === "number") return year?.toString();
  const { from, to } = year;
  if (from !== undefined && to !== undefined) {
    return from % 10 === 0 && to === from + 9 ? `${from}s` : `${from} to ${to}`;
  }
  return from === undefined ? `Before ${(to ?? 0) + 1}` : `${from} or later`;
}

/** Structured filter tokens matching `parseSearchIntentText`. */
export function filterStateToQueryTokens(state: FilterState): string[] {
  const tokens: string[] = [];
  if (state.mode) tokens.push(`mode:${state.mode}`);
  if (state.type && state.type !== "all") tokens.push(`type:${state.type}`);
  const genres = [...state.genres, ...(state.withoutGenres ?? []).map((genre) => `-${genre}`)];
  if (genres.length > 0) tokens.push(`genre:${genres.join(",")}`);
  const year = yearToken(state.year);
  if (year) tokens.push(`year:${year}`);
  if (state.origin) tokens.push(`origin:${state.origin}`);
  if (state.maxMinutes) tokens.push(`length:${state.maxMinutes}`);
  if (state.status) tokens.push(`status:${state.status}`);
  if (typeof state.minRating === "number") tokens.push(`rating:${state.minRating}`);
  if (typeof state.downloaded === "boolean") tokens.push(`downloaded:${state.downloaded}`);
  if (state.watched) tokens.push(`watched:${state.watched}`);
  if (state.release) tokens.push(`release:${state.release}`);
  if (state.audio) tokens.push(`audio:${state.audio}`);
  if (state.subtitles) tokens.push(`subtitles:${state.subtitles}`);
  if (state.provider) tokens.push(`provider:${state.provider}`);
  if (state.sort && state.sort !== "relevance") tokens.push(`sort:${state.sort}`);
  return tokens;
}

export function serializeFilterStateQuery(state: FilterState): string {
  const tokens = filterStateToQueryTokens(state);
  return [state.query, ...tokens].filter(Boolean).join(" ");
}

/** Remove one active filter word (a single genre when genres has several). */
export function removeFilterWordFromState(state: FilterState, word: FilterWord): FilterState {
  if (word.key === "genres") {
    const raw = word.label.startsWith("not ") ? word.label.slice(4) : word.label;
    return setFilterChoice(state, "genres", canonicalGenre(raw), "off");
  }
  return clearFilterStateKey(state, word.key);
}
