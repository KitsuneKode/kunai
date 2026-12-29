import { episodeInfoFromAnimePickerOption } from "@/app/bootstrap/episode-info-from-catalog";
import { searchResultFromTitleInfo, titleInfoFromSearchResult } from "@/app/bootstrap/title-info";
import { mapAnimeDiscoveryResultToProviderNative } from "@/app/discover/anime-provider-mapping";
import { describeTrending, loadDiscoverySection } from "@/app/discover/discovery-lists";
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
  cardOf,
  catalogId,
  continueCards,
  fraction,
  fromHistory,
  fromList,
  historyLookup,
  isListed,
  modeOf,
  newTitleNote,
  poster,
  queueItems,
  ROW_LIMIT,
  shareUrlOf,
  tonightFirst,
  WATCHED_LIMIT,
  watchedCards,
  type KnownTitle,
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
const STALE_MS = 24 * 60 * 60_000;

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

  localSaved(limit = MAX_TITLES - WATCHED_LIMIT): readonly PhoneCard[] {
    return this.localListCards(this.container.listService.getWatchlist(), limit);
  }

  localFavorites(limit = MAX_TITLES - WATCHED_LIMIT): readonly PhoneCard[] {
    return this.localListCards(this.container.listService.getFavorites(), limit);
  }

  async home(signal: AbortSignal): Promise<PhoneHome> {
    const lanes: readonly PhoneLane[] =
      this.container.config.defaultMode === "anime" ? ["anime", "screen"] : ["screen", "anime"];
    const [popular, saved, because] = await Promise.all([
      Promise.all(lanes.map((lane) => this.popularRow(lane, signal))),
      this.savedCards(signal, ROW_LIMIT),
      this.becauseRow(signal),
    ]);
    const rows = [
      { label: "Continue watching", cards: this.continueCards() },
      { label: "Up Next", cards: this.queueItems().map(({ card }) => card) },
      { label: "My list", cards: saved },
      ...popular.filter((row) => row !== null),
      because,
    ];
    return {
      rows: rows.filter((row) => row.cards.length > 0),
      failed: popular.includes(null) || undefined,
    };
  }

  private keysOfKnown({ title, lane }: KnownTitle): readonly string[] {
    return titleKeys(
      {
        id: title.id,
        type: title.type,
        title: title.name,
        externalIds: title.externalIds,
      },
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

  private async popularRow(lane: PhoneLane, signal: AbortSignal) {
    const found = await this.catalog.trending(modeOf(lane), signal).catch(() => null);
    if (!found) return null;
    const what = lane === "anime" ? "anime" : "films and series";
    return {
      // A copy from earlier today is as good as a new one.
      label: describeTrending(
        {
          staleSince:
            found.staleSince && found.staleSince < this.now() - STALE_MS
              ? found.staleSince
              : undefined,
        },
        this.now(),
        what,
      ),
      cards: tonightFirst(
        found.results
          .filter((result) => !this.isResultHidden(result, lane))
          .slice(0, ROW_LIMIT)
          .map((result) => this.card(result, lane)),
      ),
    };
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
    options: { readonly f?: string; readonly page?: number; readonly mixed?: boolean } = {},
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
      mixed: options.mixed === true,
    };
    if (filterLibrary) searchContext.filterLibrary = filterLibrary;
    const found = await this.catalog.search(intent, searchContext);

    const filteredResults =
      filterLibrary && found.results.length ? await filterLibrary(found.results) : found.results;
    const rawCards = filteredResults.map((result) => this.card(result, lane));
    const sort = isJsonString(intent) ? "relevance" : intent.sort;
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
    if (found.mixed) response.mixed = true;
    if (chips && chips.length > 0) response.chips = chips;
    if (note) response.note = note;
    if (canonical) response.f = canonical;
    return response;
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
    const withProgress = (episode: PhoneEpisode): PhoneEpisode => {
      const row = seen.get(`${episode.season}:${episode.episode}`);
      if (!row) return episode;
      return isFinished(row)
        ? { ...episode, finished: true }
        : { ...episode, progress: fraction(row) };
    };
    if (known.lane === "anime") {
      const options = await this.animeOptions(known, signal);
      return (options ?? []).map((option) =>
        withProgress({
          season: 1,
          episode: option.index,
          name: option.name ?? option.label,
          overview: option.overview,
          still: poster(option.previewImageUrl, "w300"),
        }),
      );
    }
    const rows = await this.catalog.episodes(catalogId(known.title), season);
    return (rows ?? []).map((row) =>
      withProgress({
        season,
        episode: row.number,
        name: row.name || `Episode ${row.number}`,
        overview: row.overview || undefined,
        still: poster(row.stillPath, "w300"),
        minutes: row.runtimeMinutes,
      }),
    );
  }

  /** Which of its episodes are filler or a recap, or null when the page made the key up. */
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
    const option = (await this.animeOptions(known, signal))?.find(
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

  private async animeOptions(known: KnownTitle, signal: AbortSignal) {
    const title = await this.prepare(known, signal);
    const providerId = this.providerFor("anime");
    const languages = playbackEpisodeCatalogLanguages({
      mode: "anime",
      title,
      config: this.container.config,
    });
    // The page, the player and the filler marks all ask for this list at the same moment.
    return this.listing.join(
      [providerId, title.id, languages.audioPreference].join(":"),
      (upstream) =>
        getAnimeEpisodeOptions({
          title,
          mode: "anime",
          provider: this.container.providerRegistry.get(providerId),
          cache: this.animeEpisodes,
          languages,
          signal: upstream,
        }),
      { signal },
    );
  }

  private async seasonsOf({ title, lane }: KnownTitle): Promise<readonly number[]> {
    if (title.type !== "series") return [];
    if (lane === "anime") return [1];
    return (await this.catalog.seasons(catalogId(title))) ?? [];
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

  continueCards(): readonly PhoneCard[] {
    return continueCards(this.container.continueWatchingService, this.keepKnown, this.now());
  }

  watchedCards(): readonly PhoneCard[] {
    return watchedCards(this.container.historyRepository, this.keepKnown, this.now());
  }

  /** My list, the newest first. It keeps no posters, so a missing one is looked up. */
  async savedCards(
    signal: AbortSignal,
    limit = MAX_TITLES - WATCHED_LIMIT,
  ): Promise<readonly PhoneCard[]> {
    return this.resolveListCards(this.container.listService.getWatchlist(), signal, limit);
  }

  /** Favorites, newest first. */
  async favoriteCards(
    signal: AbortSignal,
    limit = MAX_TITLES - WATCHED_LIMIT,
  ): Promise<readonly PhoneCard[]> {
    return this.resolveListCards(this.container.listService.getFavorites(), signal, limit);
  }

  queueItems(): readonly PhoneQueueItem[] {
    return queueItems(this.container, this.keepKnown, this.now());
  }

  private localListCards(rawItems: readonly ListItem[], limit: number): readonly PhoneCard[] {
    return rawItems
      .toReversed()
      .slice(0, limit)
      .flatMap((item) => {
        const found = fromList(this.container.historyRepository, item, this.keepKnown);
        return found ? [cardOf(found.key, found.known, this.now())] : [];
      });
  }

  private async resolveListCards(
    rawItems: readonly ListItem[],
    signal: AbortSignal,
    limit: number,
  ): Promise<readonly PhoneCard[]> {
    const items = rawItems.toReversed().slice(0, limit);
    const cards = await Promise.all(
      items.map(async (item) => {
        const found = fromList(this.container.historyRepository, item, this.keepKnown);
        if (!found) return null;
        const { key, known } = found;
        if (known.title.posterUrl) return cardOf(key, known, this.now());
        const { title, lane } = known;
        const detail = await this.catalog
          .page(title.id, title.type, signal, {
            externalIds: title.externalIds,
            isAnime: lane === "anime",
          })
          .catch(() => null);
        const withPoster = this.keepKnown({
          lane,
          title: {
            ...title,
            year: title.year ?? detail?.year,
            posterUrl: detail?.artwork?.poster,
          },
        });
        return withPoster && cardOf(key, withPoster.known, this.now());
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
