import { episodeInfoFromAnimePickerOption } from "@/app/bootstrap/episode-info-from-catalog";
import { titleFromHistorySelection } from "@/app/bootstrap/launch-entry";
import { searchResultFromTitleInfo, titleInfoFromSearchResult } from "@/app/bootstrap/title-info";
import { mapAnimeDiscoveryResultToProviderNative } from "@/app/discover/anime-provider-mapping";
import { describeTrending, loadDiscoverySection } from "@/app/discover/discovery-lists";
import { getAnimeEpisodeOptions } from "@/app/playback/playback-episode-catalog";
import { playbackEpisodeCatalogLanguages } from "@/app/playback/playback-profile-context";
import { resumeSecondsFromHistoryForEpisode } from "@/app/playback/playback-resume-from-history";
import { enrichSelectedTitleIdentity } from "@/app/search/enrich-selected-title";
import { resolveShellModeForSearchResult } from "@/app/search/search-selection-routing";
import type { Container } from "@/container";
import { resolveCatalogPosterUrl } from "@/domain/catalog/resolve-catalog-poster-url";
import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import { classifyPersistedKind } from "@/domain/media/content-kind";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import type { EpisodeInfo, EpisodePickerOption, SearchResult, TitleInfo } from "@/domain/types";
import { createKeyedJoiner } from "@/infra/concurrency/keyed-joiner";
import { fetchTitlePage } from "@/services/catalog/title-page";
import { historyProviderLane, isFinished } from "@/services/continuation/history-progress";
import { searchTitles } from "@/services/search/SearchRoutingService";
import { fetchEpisodes, fetchSeasons } from "@/tmdb";
import type { HistoryProgress, HistoryTitleLookup } from "@kunai/storage";

import type {
  PhoneCard,
  PhoneEpisode,
  PhoneEpisodeRef,
  PhoneHome,
  PhoneLane,
  PhoneSearch,
  PhoneTitle,
} from "./phone-types";

/** A page asks for one title at a time, so this only has to outlast a long evening of browsing. */
const MAX_TITLES = 2_000;
const ROW_LIMIT = 20;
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

/** Said about a film that has just come out or is still to come. */
function newFilmNote(film: TitleInfo, now: number, date = film.release?.airDate) {
  const out = film.type === "movie" && date ? Date.parse(date) : Number.NaN;
  if (Number.isNaN(out) || out < now - CINEMA_MS) return undefined;
  return out > now
    ? `Comes out on ${day.format(out)}, so sources do not have it yet.`
    : `Came out on ${day.format(out)}. Sources often do not have a film this new.`;
}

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
    >,
    private readonly catalog: PhoneCatalog = liveCatalog,
    private readonly now: () => number = Date.now,
  ) {}

  known(key: string): KnownTitle | undefined {
    return this.titles.get(key);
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

  async home(signal: AbortSignal): Promise<PhoneHome> {
    const lanes: readonly PhoneLane[] =
      this.container.config.defaultMode === "anime" ? ["anime", "screen"] : ["screen", "anime"];
    const popular = await Promise.all(lanes.map((lane) => this.popularRow(lane, signal)));
    const rows = [
      { label: "Continue watching", cards: this.continueCards() },
      { label: "Up Next", cards: this.queueCards() },
      ...popular.filter((row) => row !== null),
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
      // What can be watched tonight goes first.
      cards: found.results
        .slice(0, ROW_LIMIT)
        .map((result) => this.card(result, lane))
        .toSorted((one, two) => Number(one.tooNew ?? false) - Number(two.tooNew ?? false)),
    };
  }

  async search(query: string, lane: PhoneLane, signal: AbortSignal): Promise<PhoneSearch> {
    const found = await this.catalog.search(query, {
      mode: modeOf(lane),
      providerId: this.providerFor(lane),
      animeLanguageProfile: this.container.config.animeLanguageProfile,
      searchRegistry: this.container.searchRegistry,
      providerRegistry: this.container.providerRegistry,
      signal,
    });
    return {
      cards: found.results.map((result) => this.card(result, lane)),
      failed: found.results.length === 0 && (found.providerSearchFailures?.length ?? 0) > 0,
    };
  }

  async title(key: string, signal: AbortSignal): Promise<PhoneTitle | null> {
    const known = this.titles.get(key);
    if (!known) return null;
    const { title } = known;
    const [detail, seasons] = await Promise.all([
      this.catalog
        .page(title.id, title.type, signal, {
          externalIds: title.externalIds,
          isAnime: known.lane === "anime",
        })
        .catch(() => null),
      this.seasonsOf(known),
    ]);
    const next = this.nextFor(known);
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
      note: newFilmNote(title, this.now(), detail?.releaseDate),
      seasons,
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
    return getAnimeEpisodeOptions({
      title,
      mode: "anime",
      provider: this.container.providerRegistry.get(this.providerFor("anime")),
      cache: this.animeEpisodes,
      languages: playbackEpisodeCatalogLanguages({
        mode: "anime",
        title,
        config: this.container.config,
      }),
      signal,
    });
  }

  private async seasonsOf({ title, lane }: KnownTitle): Promise<readonly number[]> {
    if (title.type !== "series") return [];
    if (lane === "anime") return [1];
    return (await this.catalog.seasons(catalogId(title))) ?? [];
  }

  private nextFor(known: KnownTitle): PhoneEpisodeRef {
    const decision = this.container.continueWatchingService.projectTitle(historyLookup(known));
    return {
      season: decision.season ?? decision.anchor?.season ?? 1,
      episode: decision.episode ?? decision.anchor?.episode ?? 1,
    };
  }

  continueCards(): readonly PhoneCard[] {
    return this.container.continueWatchingService.recentRow(ROW_LIMIT).flatMap((decision) => {
      const { anchor } = decision;
      if (!anchor || (decision.state !== "resume" && decision.state !== "next-up")) return [];
      const provider = historyProviderLane(anchor);
      if (provider === "youtube") return [];
      const title = titleFromHistorySelection({ titleId: anchor.titleId, entry: anchor });
      const key = this.remember({ title, lane: provider === "anime" ? "anime" : "screen" });
      const known = this.titles.get(key);
      if (!known) return [];
      const episode =
        title.type === "series"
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

  private queueCards(): readonly PhoneCard[] {
    return this.container.queueService
      .getUnplayed()
      .slice(0, ROW_LIMIT)
      .flatMap((entry) => {
        if (entry.mediaKind === "video" || entry.externalIds?.youtubeId) return [];
        const anime = entry.mediaKind === "anime";
        const type = entry.contentType ?? (entry.mediaKind === "movie" ? "movie" : "series");
        const title: TitleInfo = {
          id: entry.titleId,
          type,
          name: entry.title,
          externalIds: entry.externalIds,
          isAnime: anime || undefined,
          posterUrl: this.container.historyRepository.getLatestForTitle(entry.titleId)?.posterUrl,
        };
        const key = this.remember({ title, lane: anime ? "anime" : "screen" });
        const known = this.titles.get(key);
        if (!known) return [];
        const number = entry.episode ?? entry.absoluteEpisode;
        const episode =
          type === "series" && number ? { season: entry.season ?? 1, episode: number } : undefined;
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
      tooNew: newFilmNote(title, this.now()) ? true : undefined,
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
