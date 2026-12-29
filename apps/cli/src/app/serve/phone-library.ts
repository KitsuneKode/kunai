import { episodeInfoFromAnimePickerOption } from "@/app/bootstrap/episode-info-from-catalog";
import { searchResultFromTitleInfo, titleInfoFromSearchResult } from "@/app/bootstrap/title-info";
import { mapAnimeDiscoveryResultToProviderNative } from "@/app/discover/anime-provider-mapping";
import { loadDiscoverySection } from "@/app/discover/discovery-lists";
import { pickSurpriseCandidate } from "@/app/discover/random-results";
import { getAnimeEpisodeOptions } from "@/app/playback/playback-episode-catalog";
import { playbackEpisodeCatalogLanguages } from "@/app/playback/playback-profile-context";
import { resumeSecondsFromHistoryForEpisode } from "@/app/playback/playback-resume-from-history";
import {
  buildLocalFilterFacts,
  matchesLibraryWatchedFilter,
} from "@/app/search/browse-local-filter-facts";
import { enrichSelectedTitleIdentity } from "@/app/search/enrich-selected-title";
import { resolveShellModeForSearchResult } from "@/app/search/search-selection-routing";
import type { Container } from "@/container";
import { titleKeys } from "@/domain/catalog/title-keys";
import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import type { SearchIntent } from "@/domain/search/SearchIntent";
import type { EpisodeInfo, EpisodePickerOption, SearchResult, TitleInfo } from "@/domain/types";
import { createKeyedJoiner } from "@/infra/concurrency/keyed-joiner";
import { fetchTitlePage } from "@/services/catalog/title-page";
import { isFinished } from "@/services/continuation/history-progress";
import { hiddenTitles as defaultHiddenTitles } from "@/services/persistence/hidden-titles";
import { searchTitles, type SearchRoutingContext } from "@/services/search/SearchRoutingService";
import { fetchEpisodes, fetchSeasons } from "@/tmdb";
import type { HistoryProgress, ListItem } from "@kunai/storage";
import { isJsonString } from "@kunai/types";

type PhoneSearchDraft = { -readonly [K in keyof PhoneSearch]: PhoneSearch[K] };

import { phoneAround, phoneMarks, type PhoneEpisodeList } from "./phone-around";
import {
  ALLOWED_TRAILER_URL,
  buildPopularRows,
  cardOf,
  catalogId,
  composePhoneHome,
  continueCards,
  episodeListCards,
  fromHistory,
  fromList,
  historyLookup,
  HOME_GENRE_ROWS,
  isListed,
  modeOf,
  newTitleNote,
  poster,
  posterLookupFromHistory,
  queueItems,
  rankSearchCandidates,
  ROW_LIMIT,
  shareUrlOf,
  tonightFirst,
  WATCHED_LIMIT,
  watchedCards,
  type KnownTitle,
  type RankedSearchCandidate,
} from "./phone-cards";
import {
  buildPhoneChips,
  laneLabel,
  MAX_SEARCH_PAGE,
  preparePhoneSearch,
  reconcilePhoneEvidence,
} from "./phone-filters";
import { followStateOf } from "./phone-following";
import type {
  PhoneAround,
  PhoneCard,
  PhoneEpisode,
  PhoneEpisodeRef,
  PhoneHome,
  PhoneLane,
  PhoneMarks,
  PhoneQueueItem,
  PhoneRow,
  PhoneSearch,
  PhoneTitle,
} from "./phone-types";

export { ALLOWED_TRAILER_URL, historyLookup, isListed, modeOf, type KnownTitle };

/** A page asks for one title at a time, so this only has to outlast a long evening of browsing. */
const MAX_TITLES = 2_000;
const CAST_LIMIT = 12;
const HOME_ROW_TTL_MS = 15 * 60_000;
const CONTINUE_ART_LIMIT = 6;
const LIST_POSTER_FETCH_LIMIT = 12;
const LIST_POSTER_BUDGET_MS = 1_500;
const NO_LIST = "Episodes did not load. Check your connection and try again.";

/** Catalog calls, so tests can answer them without the network. */
export type PhoneCatalog = {
  readonly search: typeof searchTitles;
  readonly trending: typeof loadDiscoverySection;
  readonly page: typeof fetchTitlePage;
  readonly seasons: typeof fetchSeasons;
  readonly episodes: typeof fetchEpisodes;
};

const liveCatalog: PhoneCatalog = {
  search: searchTitles,
  trending: loadDiscoverySection,
  page: fetchTitlePage,
  seasons: fetchSeasons,
  episodes: fetchEpisodes,
};

/**
 * Everything the phone page shows about titles.
 *
 * A title the page names must be one this server showed first: `remember`
 * hands out the key and `known` turns it back, so nothing a page sends is
 * trusted as an id, an address or a name.
 */
export class PhoneLibrary {
  private readonly titles = new Map<string, KnownTitle>();
  private readonly prepared = new Map<string, TitleInfo>();
  private readonly preparing = createKeyedJoiner<TitleInfo>();
  private readonly animeEpisodes = new Map<string, readonly EpisodePickerOption[] | undefined>();
  private readonly listing = createKeyedJoiner<readonly EpisodePickerOption[] | undefined>();
  private readonly rowCache = new Map<
    string,
    { readonly expiresAt: number; readonly row: PhoneRow }
  >();
  private topKeys = new Set<string>();

  constructor(
    private readonly container: Pick<
      Container,
      | "config"
      | "providerRegistry"
      | "searchRegistry"
      | "historyRepository"
      | "continueWatchingService"
      | "queueService"
      | "catalogIdentityService"
      | "listService"
      | "recommendationService"
      | "episodeMarks"
    > &
      Partial<Pick<Container, "followedTitleRepository">>,
    private readonly catalog: PhoneCatalog = liveCatalog,
    private readonly now: () => number = Date.now,
    private readonly hidden: Pick<typeof defaultHiddenTitles, "has" | "set"> = defaultHiddenTitles,
    private readonly random: () => number = Math.random,
  ) {}

  known(key: string): KnownTitle | undefined {
    return this.titles.get(key);
  }

  /** Registers a catalog result (for example from the release calendar) so its title page opens. */
  register(result: SearchResult, asked: PhoneLane): PhoneCard {
    return this.card(result, asked);
  }

  currentYear(): number {
    return new Date(this.now()).getUTCFullYear();
  }

  providerFor(lane: PhoneLane): string {
    return lane === "anime" ? this.container.config.animeProvider : this.container.config.provider;
  }

  resumeAt(known: KnownTitle, ref: PhoneEpisodeRef): number {
    return resumeSecondsFromHistoryForEpisode(
      this.container.historyRepository,
      historyLookup(known),
      ref,
    );
  }

  /** Cards we can show and play before the online catalog responds. */
  localHome(): PhoneHome {
    const rows = [
      { label: "Continue watching", cards: this.continueCards() },
      { label: "Up Next", cards: this.queueItems().map(({ card }) => card) },
      { label: "My list", cards: this.localSaved(ROW_LIMIT) },
    ];
    return { rows: rows.filter((row) => row.cards.length > 0) };
  }

  async home(signal: AbortSignal): Promise<PhoneHome> {
    const lanes: readonly PhoneLane[] =
      this.container.config.defaultMode === "anime" ? ["anime", "screen"] : ["screen", "anime"];
    const [continuing, popularGroups, saved, because] = await Promise.all([
      this.enrichContinueBackdrops(this.continueCards(), signal),
      Promise.all(lanes.map((lane) => this.popularRows(lane, signal))),
      this.savedCards(signal, ROW_LIMIT),
      this.becauseRow(signal),
    ]);
    const watchlist = this.container.listService.getWatchlist();
    const { home, topKeys } = composePhoneHome({
      continuing,
      queue: this.queueItems().map(({ card }) => card),
      saved,
      because,
      popularRows: popularGroups.flatMap((group) => group ?? []),
      failed: popularGroups.includes(null),
      defaultMode: this.container.config.defaultMode,
      isSaved: (key) => {
        const known = this.titles.get(key);
        return known ? watchlist.some((item) => isListed(item, known)) : false;
      },
    });
    this.topKeys = topKeys;
    return home;
  }

  /** Fetches one lazy Home genre row on demand, reusing a bounded 15-minute cache. */
  async homeRow(id: string, signal: AbortSignal): Promise<PhoneRow | null> {
    const spec = HOME_GENRE_ROWS.find((entry) => entry.id === id);
    if (!spec) return null;
    const cached = this.rowCache.get(id);
    if (cached && cached.expiresAt > this.now()) return cached.row;
    const found = await this.search("", spec.lane, signal, { f: spec.f, page: 1 }).catch(
      () => null,
    );
    if (!found) return null;
    const cards = found.cards.filter((card) => !this.topKeys.has(card.key)).slice(0, ROW_LIMIT);
    const row: PhoneRow = { label: spec.label, cards };
    if (cards.length > 0) this.rowCache.set(id, { expiresAt: this.now() + HOME_ROW_TTL_MS, row });
    return row;
  }

  private async enrichContinueBackdrops(
    cards: readonly PhoneCard[],
    signal: AbortSignal,
  ): Promise<readonly PhoneCard[]> {
    const head = await Promise.all(
      cards.slice(0, CONTINUE_ART_LIMIT).map(async (card) => {
        const known = card.backdrop ? undefined : this.titles.get(card.key);
        if (!known) return card;
        const detail = await this.catalog
          .page(known.title.id, known.title.type, signal, {
            externalIds: known.title.externalIds,
            isAnime: known.lane === "anime",
          })
          .catch(() => null);
        const wide = poster(detail?.artwork?.backdrop, "w780");
        if (!wide) return card;
        this.remember({
          lane: known.lane,
          title: {
            ...known.title,
            artwork: { ...known.title.artwork, backdropUrl: detail?.artwork?.backdrop },
          },
        });
        return { ...card, backdrop: wide };
      }),
    );
    return [...head, ...cards.slice(CONTINUE_ART_LIMIT)];
  }

  private keysOfKnown({ title, lane }: KnownTitle): readonly string[] {
    return titleKeys(
      { id: title.id, type: title.type, title: title.name, externalIds: title.externalIds },
      modeOf(lane),
    );
  }
  private isResultHidden(result: SearchResult, lane: PhoneLane): boolean {
    return this.hidden.has(titleKeys(result, modeOf(lane)));
  }
  isHidden(known: KnownTitle): boolean {
    return this.hidden.has(this.keysOfKnown(known));
  }
  setHidden(known: KnownTitle, hidden: boolean): boolean {
    this.hidden.set(known.title.name, this.keysOfKnown(known), hidden);
    return hidden;
  }

  async surprise(lane: PhoneLane | undefined, signal: AbortSignal): Promise<PhoneCard | null> {
    const chosenLane: PhoneLane =
      lane ?? (this.container.config.defaultMode === "anime" ? "anime" : "screen");
    const found = await this.catalog.trending(modeOf(chosenLane), signal).catch(() => null);
    if (!found) return null;
    const pool = found.results.filter((result) => !this.isResultHidden(result, chosenLane));
    const pick = pickSurpriseCandidate(pool, this.random);
    return pick ? this.card(pick, chosenLane) : null;
  }

  private async popularRows(
    lane: PhoneLane,
    signal: AbortSignal,
  ): Promise<readonly PhoneRow[] | null> {
    const found = await this.catalog.trending(modeOf(lane), signal).catch(() => null);
    if (!found) return null;
    const rows = buildPopularRows({
      lane,
      results: found.results.filter((result) => !this.isResultHidden(result, lane)),
      staleSince: found.staleSince,
      now: this.now(),
      toCard: (result, targetLane) => this.card(result, targetLane),
    });
    if (lane !== "screen") return rows;
    // TMDB /trending/all/week can lean heavily toward films; top up a sparse series row once.
    const seriesRow = rows.find((r) => r.label.startsWith("Popular series"));
    const filmCount = rows.find((r) => r.label.startsWith("Popular films"))?.cards.length ?? 0;
    if ((seriesRow && seriesRow.cards.length >= 4) || (!seriesRow && filmCount < 4)) return rows;
    const extra = await this.search("", "screen", signal, { f: "type:series", page: 1 }).catch(
      () => null,
    );
    if (!extra?.cards.length) return rows;
    const merged = [
      ...(seriesRow?.cards ?? []),
      ...extra.cards.filter((c) => !seriesRow?.cards.some((s) => s.key === c.key)),
    ].slice(0, ROW_LIMIT);
    return seriesRow
      ? rows.map((r) => (r === seriesRow ? { label: r.label, cards: merged } : r))
      : [...rows, { label: "Popular series this week", cards: merged }];
  }

  /** More like the last film or series watched. */
  private async becauseRow(signal: AbortSignal): Promise<PhoneRow> {
    const nothing: PhoneRow = { label: "", cards: [] };
    const last = this.container.historyRepository
      .listLatestByTitle(ROW_LIMIT)
      .map((row) => fromHistory(row, this.keepKnown))
      .find((found) => found?.known.lane === "screen");
    if (!last) return nothing;
    const cards = await this.similarTo(last.known, last.known.title, signal).catch(() => []);
    return { label: `Because you watched ${last.known.title.name}`, cards };
  }

  /** Titles like this one, or null when the page made the key up. */
  async similar(key: string, signal: AbortSignal): Promise<readonly PhoneCard[] | null> {
    const known = this.titles.get(key);
    if (!known) return null;
    // Only an anime needs its other catalog's number looked up first.
    const title = known.lane === "anime" ? await this.prepare(known, signal) : known.title;
    return this.similarTo(known, title, signal);
  }

  private async similarTo({ lane }: KnownTitle, title: TitleInfo, signal: AbortSignal) {
    const id = resolveProvenNumericTmdbId(title, modeOf(lane));
    if (!id) return [];
    const { items } = await this.container.recommendationService.getForTitle(
      id,
      title.type,
      signal,
    );
    return items
      .filter((item) => !this.isResultHidden(item, lane))
      .map((item) => this.card(item, lane));
  }

  async search(
    query: string | SearchIntent,
    lane: PhoneLane,
    signal: AbortSignal,
    options: { readonly f?: string; readonly page?: number } = {},
  ): Promise<PhoneSearch> {
    const { intent, textQuery, watchedFilter, filterState, canonical, errors } = preparePhoneSearch(
      { query, lane, f: options.f },
    );
    const filterLibrary = watchedFilter
      ? async (rows: SearchResult[]) =>
          rows.filter((row) => {
            const latest = this.container.historyRepository.listByTitleIdentity(
              historyLookup({ title: titleInfoFromSearchResult(row), lane }),
            )[0];
            return matchesLibraryWatchedFilter(
              buildLocalFilterFacts({ result: row, historyEntry: latest ?? null }),
              watchedFilter,
            );
          })
      : undefined;
    const searchContext: SearchRoutingContext = {
      mode: modeOf(lane),
      providerId: this.providerFor(lane),
      animeLanguageProfile: this.container.config.animeLanguageProfile,
      searchRegistry: this.container.searchRegistry,
      providerRegistry: this.container.providerRegistry,
      signal,
      page: options.page ?? 1,
    };
    if (filterLibrary) searchContext.filterLibrary = filterLibrary;
    const found = await this.catalog.search(intent, searchContext);

    const filteredResults =
      filterLibrary && found.results.length ? await filterLibrary(found.results) : found.results;
    const sort = isJsonString(intent) ? "relevance" : intent.sort;
    const orderedResults =
      textQuery && sort === "relevance"
        ? rankSearchCandidates(
            textQuery,
            filteredResults.map((result) => ({ result, lane })),
            this.now(),
          ).map(({ result }) => result)
        : filteredResults;
    const rawCards = orderedResults.map((result) => this.card(result, lane));
    const cards =
      !textQuery && sort !== "recent" && sort !== "rating" ? tonightFirst(rawCards) : rawCards;
    const nextPage =
      found.nextPage !== undefined && found.nextPage <= MAX_SEARCH_PAGE
        ? found.nextPage
        : undefined;
    const { chips, note: caveatNote } =
      canonical || errors > 0
        ? buildPhoneChips({
            state: filterState,
            lane,
            year: this.currentYear(),
            evidence: reconcilePhoneEvidence(found.evidence, Boolean(watchedFilter)),
            hasTextQuery: Boolean(textQuery),
            ignoredErrors: errors,
          })
        : { chips: undefined, note: undefined };
    const note = [caveatNote, ...(found.warnings ?? [])].filter(Boolean).join(" ") || undefined;

    const response: PhoneSearchDraft = {
      cards,
      failed: found.results.length === 0 && (found.providerSearchFailures?.length ?? 0) > 0,
      laneLabel: laneLabel(lane),
    };
    if (nextPage !== undefined) response.nextPage = nextPage;
    if (chips && chips.length > 0) response.chips = chips;
    if (note) response.note = note;
    if (canonical) response.f = canonical;
    return response;
  }

  /** Unified search across films, series, and anime ranked into one list with the best match first. */
  async searchAll(
    query: string,
    signal: AbortSignal,
    options: { readonly page?: number } = {},
  ): Promise<PhoneSearch> {
    const page = options.page ?? 1;
    const runLane = (lane: PhoneLane) =>
      this.catalog
        .search(query, {
          mode: modeOf(lane),
          providerId: this.providerFor(lane),
          animeLanguageProfile: this.container.config.animeLanguageProfile,
          searchRegistry: this.container.searchRegistry,
          providerRegistry: this.container.providerRegistry,
          signal,
          page,
        })
        .then((res) => ({
          results: res.results,
          nextPage: res.nextPage,
          failed: res.results.length === 0 && (res.providerSearchFailures?.length ?? 0) > 0,
        }))
        .catch((error) => {
          if (signal.aborted) throw error;
          const results: SearchResult[] = [];
          return { results, nextPage: undefined, failed: true };
        });
    const [screen, anime] = await Promise.all([runLane("screen"), runLane("anime")]);
    const candidates: RankedSearchCandidate[] = [
      ...anime.results.map((result) => ({ result, lane: "anime" as const })),
      ...screen.results.map((result) => ({ result, lane: "screen" as const })),
    ];
    const cards = rankSearchCandidates(query, candidates, this.now()).map(({ result, lane }) =>
      this.card(result, lane),
    );
    const nextPages = [screen.nextPage, anime.nextPage].filter(
      (n): n is number => n !== undefined && n <= MAX_SEARCH_PAGE,
    );
    return {
      cards,
      failed: cards.length === 0 && screen.failed && anime.failed,
      ...(nextPages.length > 0 ? { nextPage: Math.min(...nextPages) } : {}),
    };
  }

  async title(key: string, signal: AbortSignal): Promise<PhoneTitle | null> {
    const known = this.titles.get(key);
    if (!known) return null;
    const { title } = known;
    // The page asks for these next. A list that is on its way by then comes sooner.
    if (title.type === "series")
      void this.episodes(key, this.placeOf(known).season, signal).catch(() => {});
    const [detail, seasons] = await Promise.all([
      this.catalog
        .page(title.id, title.type, signal, {
          externalIds: title.externalIds,
          isAnime: known.lane === "anime",
        })
        .catch(() => null),
      this.seasonsOf(known),
    ]);
    const next = await this.nextFor(known, detail?.airedEpisodes);
    const minutes = detail?.runtimeMinutes;
    const score = detail?.score;
    return {
      card: cardOf(key, known, this.now()),
      overview: detail?.synopsis ?? title.overview,
      backdrop: poster(detail?.artwork?.backdrop ?? title.artwork?.backdropUrl, "w780"),
      facts: [
        detail?.year ?? title.year,
        minutes ? `${minutes} min` : undefined,
        score ? `${score.toFixed(1)} out of 10` : undefined,
      ].filter((fact): fact is string => Boolean(fact)),
      genres: detail?.genres ?? [],
      note: newTitleNote(title, this.now(), detail?.releaseDate),
      seasons,
      saved: this.container.listService.getWatchlist().some((item) => isListed(item, known)),
      favorite: this.container.listService.getFavorites().some((item) => isListed(item, known)),
      following: followStateOf(this.container.followedTitleRepository, known),
      hidden: this.isHidden(known) || undefined,
      shareUrl: shareUrlOf(known),
      finished:
        title.type === "movie" && this.lastOf(known).some((row) => isFinished(row))
          ? true
          : undefined,
      cast: (detail?.cast ?? []).slice(0, CAST_LIMIT).map(({ name, role, photoUrl }) => ({
        name,
        role: role || undefined,
        photo: poster(photoUrl, "w185"),
      })),
      trailer:
        detail?.trailerUrl && ALLOWED_TRAILER_URL.test(detail.trailerUrl)
          ? detail.trailerUrl
          : undefined,
      next: {
        ...next,
        resumeSeconds: this.resumeAt(known, next),
      },
    };
  }

  async episodes(
    key: string,
    season: number,
    signal: AbortSignal,
  ): Promise<readonly PhoneEpisode[] | null> {
    const known = this.titles.get(key);
    if (!known || known.title.type !== "series") return null;
    const seen = new Map(
      this.container.continueWatchingService
        .episodeProgress(historyLookup(known))
        .map((row) => [`${row.season ?? 1}:${row.episode ?? row.absoluteEpisode}`, row] as const),
    );
    if (known.lane === "anime") {
      const rows = await this.animeOptions(known, signal);
      if (!rows) throw new Error(NO_LIST);
      return episodeListCards(known.lane, season, seen, { kind: "anime", rows });
    }
    const rows = await this.catalog.episodes(catalogId(known.title), season);
    if (rows) return episodeListCards(known.lane, season, seen, { kind: "screen", rows });
    throw new Error(NO_LIST);
  }

  /** Which episodes are filler or a recap, or null when the page made the key up. */
  async marks(key: string, signal: AbortSignal): Promise<PhoneMarks | null> {
    const list = await this.listOf(this.titles.get(key), signal);
    return list && phoneMarks(this.container, list);
  }

  /** Where Previous and Next lead from an episode. */
  async around(
    key: string,
    ref: PhoneEpisodeRef,
    signal: AbortSignal,
  ): Promise<PhoneAround | null> {
    const list = await this.listOf(this.titles.get(key), signal);
    return list && phoneAround(this.container, this.catalog, list, ref);
  }

  private async listOf(
    known: KnownTitle | undefined,
    signal: AbortSignal,
  ): Promise<PhoneEpisodeList | null> {
    if (!known || known.title.type !== "series") return null;
    if (known.lane !== "anime") return { title: { ...known.title, id: catalogId(known.title) } };
    const options = (await this.animeOptions(known, signal)) ?? [];
    const title = await this.prepare(known, signal);
    return { title, source: { providerId: this.providerFor("anime"), options } };
  }

  /** The title as its sources know it, and the episode with whatever its source needs to find it. */
  async playable(
    known: KnownTitle,
    ref: PhoneEpisodeRef,
    signal: AbortSignal,
  ): Promise<{ readonly title: TitleInfo; readonly episode: EpisodeInfo }> {
    const title = await this.prepare(known, signal);
    if (known.lane !== "anime" || title.type !== "series") return { title, episode: { ...ref } };
    const option = (await this.animeOptions(known, signal, false))?.find(
      (row) => row.index === ref.episode,
    );
    return { title, episode: option ? episodeInfoFromAnimePickerOption(option) : { ...ref } };
  }

  /** Finding an anime's id on its source can take several searches, so each title does it once. */
  private async prepare(known: KnownTitle, signal: AbortSignal): Promise<TitleInfo> {
    const id = `${known.lane}:${known.title.type}:${known.title.id}`;
    return (
      this.prepared.get(id) ??
      (await this.preparing.join(
        id,
        async (upstream) => {
          const title = await this.findIdentity(known, upstream);
          // A cancelled search must not be the answer for the rest of the evening.
          if (!upstream.aborted) this.prepared.set(id, title);
          return title;
        },
        { signal },
      ))
    );
  }

  private async findIdentity({ title, lane }: KnownTitle, signal: AbortSignal): Promise<TitleInfo> {
    const mode = modeOf(lane);
    const enriched = await enrichSelectedTitleIdentity(
      this.container.catalogIdentityService,
      title,
      mode,
      signal,
    );
    if (lane !== "anime") return enriched;
    const mapped = await mapAnimeDiscoveryResultToProviderNative(
      searchResultFromTitleInfo(enriched),
      {
        mode,
        providerId: this.providerFor(lane),
        animeLanguageProfile: this.container.config.animeLanguageProfile,
        providerRegistry: this.container.providerRegistry,
        signal,
      },
    );
    return { ...titleInfoFromSearchResult(mapped, title.name), isAnime: enriched.isAnime ?? true };
  }

  private async animeOptions(known: KnownTitle, signal: AbortSignal, borrow = true) {
    const title = await this.prepare(known, signal);
    const [registry, providerId] = [this.container.providerRegistry, this.providerFor("anime")];
    const languages = playbackEpisodeCatalogLanguages({
      mode: "anime",
      title,
      config: this.container.config,
    });
    // The page, the player and the filler marks all ask for this list at the same moment.
    return this.listing.join(
      [providerId, title.id, languages.audioPreference, borrow].join(":"),
      (upstream) =>
        getAnimeEpisodeOptions({
          title,
          mode: "anime",
          provider: registry.get(providerId),
          others: borrow ? registry.getCompatible(title, "anime") : [],
          cache: this.animeEpisodes,
          languages,
          signal: upstream,
        }),
      { signal },
    );
  }

  private async seasonsOf({ title, lane }: KnownTitle): Promise<readonly number[]> {
    if (title.type !== "series") return [];
    return lane === "anime" ? [1] : ((await this.catalog.seasons(catalogId(title))) ?? []);
  }
  private lastOf(known: KnownTitle): readonly HistoryProgress[] {
    return this.container.historyRepository.listByTitleIdentity(historyLookup(known));
  }
  /** Where someone is in a title, from the history alone. */
  private placeOf(known: KnownTitle) {
    const { state, season, episode, anchor } = this.container.continueWatchingService.projectTitle(
      historyLookup(known),
    );
    return {
      state,
      season: season ?? anchor?.season ?? 1,
      episode: episode ?? anchor?.episode ?? anchor?.absoluteEpisode ?? 1,
    };
  }

  private async nextFor(known: KnownTitle, aired: number | undefined): Promise<PhoneEpisodeRef> {
    const { state, ...at } = this.placeOf(known);
    if (state !== "up-to-date" || known.title.type !== "series") return at;
    // The last one is finished, so Play goes on. Finding an anime on its source
    // can take a while; the catalog already said how many episodes are out.
    const list: PhoneEpisodeList =
      known.lane === "anime"
        ? {
            title: known.title,
            source: {
              providerId: this.providerFor("anime"),
              options: Array.from({ length: aired ?? 0 }, (_, index) => ({
                index: index + 1,
                label: `Episode ${index + 1}`,
              })),
            },
          }
        : { title: { ...known.title, id: catalogId(known.title) } };
    const { after } = await phoneAround(this.container, this.catalog, list, at).catch(
      (): PhoneAround => ({}),
    );
    return after ?? at;
  }

  localSaved(limit = MAX_TITLES - WATCHED_LIMIT) {
    return this.localListCards(this.container.listService.getWatchlist(), limit);
  }
  localFavorites(limit = MAX_TITLES - WATCHED_LIMIT) {
    return this.localListCards(this.container.listService.getFavorites(), limit);
  }
  continueCards() {
    return continueCards(this.container.continueWatchingService, this.keepKnown, this.now());
  }
  watchedCards() {
    return watchedCards(this.container.historyRepository, this.keepKnown, this.now());
  }
  savedCards(signal: AbortSignal, limit = MAX_TITLES - WATCHED_LIMIT) {
    return this.resolveListCards(this.container.listService.getWatchlist(), signal, limit);
  }
  favoriteCards(signal: AbortSignal, limit = MAX_TITLES - WATCHED_LIMIT) {
    return this.resolveListCards(this.container.listService.getFavorites(), signal, limit);
  }
  queueItems(): readonly PhoneQueueItem[] {
    return queueItems(this.container, this.keepKnown, this.now());
  }

  private localListCards(rawItems: readonly ListItem[], limit: number): readonly PhoneCard[] {
    const posters = posterLookupFromHistory(this.container.historyRepository);
    return rawItems
      .toReversed()
      .slice(0, limit)
      .flatMap((item) => {
        const found = fromList(this.container.historyRepository, item, this.keepKnown, posters);
        return found ? [cardOf(found.key, found.known, this.now())] : [];
      });
  }

  private async resolveListCards(
    rawItems: readonly ListItem[],
    signal: AbortSignal,
    limit: number,
  ): Promise<readonly PhoneCard[]> {
    const posters = posterLookupFromHistory(this.container.historyRepository);
    const budget = AbortSignal.any([signal, AbortSignal.timeout(LIST_POSTER_BUDGET_MS)]);
    let fetched = 0;
    const cards = await Promise.all(
      rawItems
        .toReversed()
        .slice(0, limit)
        .map(async (item) => {
          const found = fromList(this.container.historyRepository, item, this.keepKnown, posters);
          if (!found) return null;
          const { key, known } = found;
          if (known.title.posterUrl || fetched >= LIST_POSTER_FETCH_LIMIT)
            return cardOf(key, known, this.now());
          fetched += 1;
          const { title, lane } = known;
          const detail = await this.catalog
            .page(title.id, title.type, budget, {
              externalIds: title.externalIds,
              isAnime: lane === "anime",
            })
            .catch(() => null);
          if (!detail) return cardOf(key, known, this.now());
          const next = this.keepKnown({
            lane,
            title: { ...title, year: title.year ?? detail.year, posterUrl: detail.artwork?.poster },
          });
          return next && cardOf(key, next.known, this.now());
        }),
    );
    return cards.filter((card) => card !== null);
  }

  private readonly keepKnown = (title: KnownTitle) => {
    const key = this.remember(title);
    const known = this.titles.get(key);
    return known ? { key, known } : null;
  };

  private card(result: SearchResult, asked: PhoneLane): PhoneCard {
    const lane =
      resolveShellModeForSearchResult(result, modeOf(asked)) === "anime" ? "anime" : "screen";
    const known = { title: titleInfoFromSearchResult(result), lane } satisfies KnownTitle;
    return cardOf(this.remember(known), known, this.now());
  }

  private remember(known: KnownTitle): string {
    const key = `${known.lane}:${known.title.type}:${known.title.id}`;
    // A row from the history knows less than one from the catalog; keep what each has.
    const before = this.titles.get(key)?.title;
    this.titles.delete(key);
    this.titles.set(key, {
      lane: known.lane,
      title: before
        ? {
            ...before,
            ...Object.fromEntries(Object.entries(known.title).filter(([, value]) => value)),
          }
        : known.title,
    });
    for (const oldest of this.titles.keys()) {
      if (this.titles.size <= MAX_TITLES) break;
      this.titles.delete(oldest);
    }
    return key;
  }
}
