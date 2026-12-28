import { episodeInfoFromAnimePickerOption } from "@/app/bootstrap/episode-info-from-catalog";
import { titleFromHistorySelection } from "@/app/bootstrap/launch-entry";
import { searchResultFromTitleInfo, titleInfoFromSearchResult } from "@/app/bootstrap/title-info";
import { mapAnimeDiscoveryResultToProviderNative } from "@/app/discover/anime-provider-mapping";
import { describeTrending, loadDiscoverySection } from "@/app/discover/discovery-lists";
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
import { resolveCatalogPosterUrl } from "@/domain/catalog/resolve-catalog-poster-url";
import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import { classifyPersistedKind } from "@/domain/media/content-kind";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import type { SearchIntent } from "@/domain/search/SearchIntent";
import type { EpisodeInfo, EpisodePickerOption, SearchResult, TitleInfo } from "@/domain/types";
import { createKeyedJoiner } from "@/infra/concurrency/keyed-joiner";
import { fetchTitlePage } from "@/services/catalog/title-page";
import { historyProviderLane, isFinished } from "@/services/continuation/history-progress";
import { searchTitles } from "@/services/search/SearchRoutingService";
import { fetchEpisodes, fetchSeasons } from "@/tmdb";
import { resolveCanonicalCatalogTitleId } from "@kunai/core";
import type { HistoryProgress, HistoryTitleLookup, ListItem, QueueEntry } from "@kunai/storage";
import type { ProviderExternalIds } from "@kunai/types";

import { phoneAround, phoneMarks, type PhoneEpisodeList } from "./phone-around";
import {
  buildPhoneChips,
  laneLabel,
  MAX_SEARCH_PAGE,
  preparePhoneSearch,
  reconcilePhoneEvidence,
} from "./phone-filters";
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

/** A page asks for one title at a time, so this only has to outlast a long evening of browsing. */
const MAX_TITLES = 2_000;
const ROW_LIMIT = 20;
const WATCHED_LIMIT = 60;
/** Must match the allowlist in `apps/iphone/src/host/Kunai.js`. */
export const ALLOWED_TRAILER_URL =
  /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/|youtu\.be\/|(?:www\.)?dailymotion\.com\/|dai\.ly\/|(?:www\.)?vimeo\.com\/)/;
const CAST_LIMIT = 12;
const STALE_MS = 24 * 60 * 60_000;
/** A film is in cinemas for about this long before it can be watched at home. */
const CINEMA_MS = 45 * 24 * 60 * 60_000;

export type KnownTitle = { readonly title: TitleInfo; readonly lane: PhoneLane };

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

export const modeOf = (lane: PhoneLane) => (lane === "anime" ? "anime" : "series");

function poster(candidate: string | null | undefined, size = "w342"): string | undefined {
  const tmdb = candidate?.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)w\d+/, `$1${size}`);
  return resolveCatalogPosterUrl(tmdb, { tmdbSize: size }) ?? undefined;
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

/** Said about a title that is still to come, or a film that has just come out. */
function newTitleNote(title: TitleInfo, now: number, date = title.release?.airDate) {
  const out = date ? Date.parse(date) : Number.NaN;
  if (out > now) return `Comes out on ${day.format(out)}, so sources do not have it yet.`;
  // A series is watched at home from its first day.
  return title.type === "movie" && out >= now - CINEMA_MS
    ? `Came out on ${day.format(out)}. Sources often do not have a film this new.`
    : undefined;
}

/** What can be watched tonight goes first. */
const tonightFirst = (cards: readonly PhoneCard[]) =>
  cards.toSorted((one, two) => Number(one.tooNew ?? false) - Number(two.tooNew ?? false));

/** The catalog wants a bare number; older history rows keep it behind "tmdb:". */
const catalogId = (title: TitleInfo) => resolveProvenNumericTmdbId(title, "series") ?? title.id;

/** How the history knows a title: under the kind it was saved as, or by an id both catalogs share. */
export function historyLookup({ title, lane }: KnownTitle): HistoryTitleLookup {
  return {
    id: title.id,
    kind: classifyPersistedKind(title, modeOf(lane)),
    title: title.name,
    externalIds: title.externalIds,
  };
}

/** One title can be on the list as `123` from a search and as `tmdb:123` from the history. */
export function isListed(
  item: { titleId: string; mediaKind: string; externalIds?: ProviderExternalIds },
  known: KnownTitle,
): boolean {
  const { id, kind, externalIds } = historyLookup(known);
  if (item.mediaKind !== kind) return false;
  const [one, other] = [
    { id: item.titleId, kind, externalIds: item.externalIds },
    { id, kind, externalIds },
  ].map((title) => resolveCanonicalCatalogTitleId(title).replace(/^tmdb:/, ""));
  return one === other;
}

function timeLeft(row: HistoryProgress): string | undefined {
  if (!row.durationSeconds || isFinished(row)) return undefined;
  const minutes = Math.ceil((row.durationSeconds - row.positionSeconds) / 60);
  return minutes > 0 ? `${minutes} min left` : undefined;
}

function fraction(row: HistoryProgress | undefined): number | undefined {
  if (!row?.durationSeconds || row.positionSeconds <= 0) return undefined;
  return Math.min(1, row.positionSeconds / row.durationSeconds);
}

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
    >,
    private readonly catalog: PhoneCatalog = liveCatalog,
    private readonly now: () => number = Date.now,
  ) {}

  known(key: string): KnownTitle | undefined {
    return this.titles.get(key);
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
      { label: "Up Next", cards: this.queueCards() },
      { label: "My list", cards: this.localSaved(ROW_LIMIT) },
    ];
    return { rows: rows.filter((row) => row.cards.length > 0) };
  }

  localSaved(limit = MAX_TITLES - WATCHED_LIMIT): readonly PhoneCard[] {
    return this.container.listService
      .getWatchlist()
      .toReversed()
      .slice(0, limit)
      .flatMap((entry) => {
        const found = this.fromList(entry);
        return found ? [this.cardOf(found.key, found.known)] : [];
      });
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
      { label: "Up Next", cards: this.queueCards() },
      { label: "My list", cards: saved },
      ...popular.filter((row) => row !== null),
      because,
    ];
    return {
      rows: rows.filter((row) => row.cards.length > 0),
      failed: popular.includes(null) || undefined,
    };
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
        found.results.slice(0, ROW_LIMIT).map((result) => this.card(result, lane)),
      ),
    };
  }

  /** More like the last film or series watched. */
  private async becauseRow(signal: AbortSignal): Promise<PhoneRow> {
    const nothing: PhoneRow = { label: "", cards: [] };
    const last = this.container.historyRepository
      .listLatestByTitle(ROW_LIMIT)
      .map((row) => this.fromHistory(row))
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
    return items.map((item) => this.card(item, lane));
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
    const found = await this.catalog.search(intent, {
      mode: modeOf(lane),
      providerId: this.providerFor(lane),
      animeLanguageProfile: this.container.config.animeLanguageProfile,
      searchRegistry: this.container.searchRegistry,
      providerRegistry: this.container.providerRegistry,
      signal,
      page: options.page ?? 1,
      ...(filterLibrary ? { filterLibrary } : {}),
    });

    const filteredResults =
      filterLibrary && found.results.length ? await filterLibrary(found.results) : found.results;
    const rawCards = filteredResults.map((result) => this.card(result, lane));
    const sort = typeof intent === "string" ? "relevance" : intent.sort;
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

    return {
      cards,
      failed: found.results.length === 0 && (found.providerSearchFailures?.length ?? 0) > 0,
      laneLabel: laneLabel(lane),
      ...(nextPage !== undefined ? { nextPage } : {}),
      ...(chips && chips.length > 0 ? { chips } : {}),
      ...(note ? { note } : {}),
      ...(canonical ? { f: canonical } : {}),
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
      card: this.cardOf(key, known),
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
    return this.container.continueWatchingService.recentRow(ROW_LIMIT).flatMap((decision) => {
      const { anchor } = decision;
      if (!anchor || (decision.state !== "resume" && decision.state !== "next-up")) return [];
      const found = this.fromHistory(anchor);
      if (!found) return [];
      const { key, known } = found;
      const episode =
        known.title.type === "series"
          ? { season: decision.season ?? 1, episode: decision.episode ?? 1 }
          : undefined;
      const resuming = decision.state === "resume";
      const parts = [
        episode ? seasonEpisodeCode(episode.season, episode.episode) : undefined,
        resuming ? timeLeft(anchor) : "Next episode",
      ].filter((part) => part !== undefined);
      return [
        {
          ...this.cardOf(key, known),
          detail: parts.join(", ") || undefined,
          progress: resuming ? fraction(anchor) : undefined,
          episode,
        },
      ];
    });
  }

  private fromHistory(row: HistoryProgress) {
    const provider = historyProviderLane(row);
    if (provider === "youtube") return null;
    return this.keep({
      title: titleFromHistorySelection({ titleId: row.titleId, entry: row }),
      lane: provider === "anime" ? "anime" : "screen",
    });
  }

  /** Every title that was started, the last one first. */
  watchedCards(): readonly PhoneCard[] {
    return this.container.historyRepository.listLatestByTitle(WATCHED_LIMIT).flatMap((row) => {
      const found = this.fromHistory(row);
      if (!found) return [];
      const number = row.episode ?? row.absoluteEpisode;
      const parts = [
        found.known.title.type === "series" && number
          ? seasonEpisodeCode(row.season ?? 1, number)
          : undefined,
        isFinished(row) ? "Watched" : timeLeft(row),
      ].filter((part) => part !== undefined);
      return [
        {
          ...this.cardOf(found.key, found.known),
          detail: parts.join(", ") || undefined,
          progress: isFinished(row) ? undefined : fraction(row),
        },
      ];
    });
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

  localFavorites(limit = MAX_TITLES - WATCHED_LIMIT): readonly PhoneCard[] {
    return this.container.listService
      .getFavorites()
      .toReversed()
      .slice(0, limit)
      .flatMap((item) => {
        const found = this.fromList(item);
        return found ? [this.cardOf(found.key, found.known)] : [];
      });
  }

  /** Up Next items with their queue row ids for reordering and removal. */
  queueItems(): readonly PhoneQueueItem[] {
    return this.container.queueService
      .getUnplayed()
      .slice(0, ROW_LIMIT)
      .flatMap((entry) => {
        const found = this.fromList(entry);
        if (!found) return [];
        const { key, known } = found;
        const number = entry.episode ?? entry.absoluteEpisode;
        const episode =
          known.title.type === "series" && number
            ? { season: entry.season ?? 1, episode: number }
            : undefined;
        return [
          {
            id: entry.id,
            card: {
              ...this.cardOf(key, known),
              detail: episode && seasonEpisodeCode(episode.season, episode.episode),
              episode,
            },
          },
        ];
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
        const found = this.fromList(item);
        if (!found) return null;
        const { key, known } = found;
        if (known.title.posterUrl) return this.cardOf(key, known);
        const { title, lane } = known;
        const detail = await this.catalog
          .page(title.id, title.type, signal, {
            externalIds: title.externalIds,
            isAnime: lane === "anime",
          })
          .catch(() => null);
        const withPoster = this.keep({
          lane,
          title: {
            ...title,
            year: title.year ?? detail?.year,
            posterUrl: detail?.artwork?.poster,
          },
        });
        return withPoster && this.cardOf(key, withPoster.known);
      }),
    );
    return cards.filter((card) => card !== null);
  }

  private fromList(entry: ListItem | QueueEntry) {
    if (entry.mediaKind === "video" || entry.externalIds?.youtubeId) return null;
    const anime = entry.mediaKind === "anime";
    return this.keep({
      lane: anime ? "anime" : "screen",
      title: {
        id: entry.titleId,
        type: entry.contentType ?? (entry.mediaKind === "movie" ? "movie" : "series"),
        name: entry.title,
        externalIds: entry.externalIds,
        isAnime: anime || undefined,
        posterUrl: this.container.historyRepository.getLatestForTitle(entry.titleId)?.posterUrl,
      },
    });
  }

  private keep(title: KnownTitle) {
    const key = this.remember(title);
    const known = this.titles.get(key);
    return known ? { key, known } : null;
  }

  private queueCards(): readonly PhoneCard[] {
    return this.container.queueService
      .getUnplayed()
      .slice(0, ROW_LIMIT)
      .flatMap((entry) => {
        const found = this.fromList(entry);
        if (!found) return [];
        const { key, known } = found;
        const number = entry.episode ?? entry.absoluteEpisode;
        const episode =
          known.title.type === "series" && number
            ? { season: entry.season ?? 1, episode: number }
            : undefined;
        return [
          {
            ...this.cardOf(key, known),
            detail: episode && seasonEpisodeCode(episode.season, episode.episode),
            episode,
          },
        ];
      });
  }

  private card(result: SearchResult, asked: PhoneLane): PhoneCard {
    const lane =
      resolveShellModeForSearchResult(result, modeOf(asked)) === "anime" ? "anime" : "screen";
    const known = { title: titleInfoFromSearchResult(result), lane } satisfies KnownTitle;
    return this.cardOf(this.remember(known), known);
  }

  private cardOf(key: string, { title, lane }: KnownTitle): PhoneCard {
    const kind = classifyPersistedKind(title, modeOf(lane));
    return {
      key,
      title: title.name,
      kind: kind === "anime" ? "anime" : title.type === "movie" ? "film" : "series",
      year: title.year || undefined,
      poster: poster(title.posterUrl),
      tooNew: newTitleNote(title, this.now()) ? true : undefined,
    };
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
