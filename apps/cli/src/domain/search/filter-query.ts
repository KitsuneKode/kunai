import { canonicalGenre, setFilterChoice, yearToken, type FilterWord } from "./filter-catalog";
import { clearFilterStateKey, type FilterState } from "./SearchIntent";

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
