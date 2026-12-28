// Which episodes of an anime are filler or recap, for any list of its episodes.
//
// `peek` answers from what is saved and never waits. `load` runs beside
// whatever the viewer is doing: it finds the show on MyAnimeList, reads its
// whole episode list through Jikan, matches that list to the one given, and
// saves the result under that list, so a continue row knows it next time
// without asking the source again.

import { isAnimeContent } from "@/domain/media/content-kind";
import {
  marksFromSource,
  matchSeasonEpisodes,
  matchSourceEpisodes,
  type EpisodeMarks,
  type EpisodeSkipRules,
  type ListedEpisode,
  type MarkedEpisodeRow,
} from "@/domain/media/episode-marks";
import type { EpisodePickerOption, TitleInfo } from "@/domain/types";
import { createKeyedJoiner } from "@/infra/concurrency/keyed-joiner";
import type { ArmShowEntry } from "@/services/catalog/arm-client";
import type { DurableJsonCache } from "@/services/catalog/durable-json-cache";
import type { EpisodeMarksCache } from "@/services/catalog/episode-marks-cache";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** A show that aired an episode this month gets a fresh list every day. */
const AIRING_WINDOW_MS = 30 * DAY_MS;
const AIRING_FRESH_MS = DAY_MS;
const FINISHED_FRESH_MS = 30 * DAY_MS;
const IDENTITY_FRESH_MS = 30 * DAY_MS;

export type EpisodeMarksTitle = Pick<TitleInfo, "id" | "externalIds" | "genreIds" | "isAnime">;

/** Whose list of episodes the numbers belong to. */
export type EpisodeListOwner =
  | { readonly kind: "source"; readonly providerId: string }
  /** Seasons and episodes as TMDB counts them. */
  | { readonly kind: "seasons" }
  /** 1 to the number of episodes AniList gives the title. */
  | { readonly kind: "catalog" };

export type EpisodeMarksAnswer =
  | { readonly kind: "known"; readonly marks: EpisodeMarks }
  /** MyAnimeList counts this show another way, or does not have it. */
  | { readonly kind: "unmatched" }
  /** The list could not be read this time. */
  | { readonly kind: "unavailable" }
  /** Not an anime, so there is nothing to know. */
  | { readonly kind: "not-anime" };

export type EpisodeMarksServiceDeps = {
  readonly cache: EpisodeMarksCache;
  readonly loadList: (malId: number) => Promise<{
    readonly episodes: readonly MarkedEpisodeRow[];
    readonly complete: boolean;
  }>;
  /** null when AniList's title is not on MyAnimeList, undefined when nobody answered. */
  readonly findMalId: (anilistId: string) => Promise<string | null | undefined>;
  readonly findShowEntries: (tmdbId: string) => Promise<readonly ArmShowEntry[] | undefined>;
  readonly loadSeasons: (tmdbId: string) => Promise<readonly number[] | null>;
  readonly loadEpisodes: (
    tmdbId: string,
    season: number,
  ) => Promise<readonly { readonly number: number; readonly airDate?: string }[] | null>;
  readonly now?: () => number;
};

const UNMATCHED: EpisodeMarksAnswer = { kind: "unmatched" };
const UNAVAILABLE: EpisodeMarksAnswer = { kind: "unavailable" };
const NOT_ANIME: EpisodeMarksAnswer = { kind: "not-anime" };

export function skipRulesFrom(config: {
  readonly skipFillerEpisodes: boolean;
  readonly skipRecapEpisodes: boolean;
}): EpisodeSkipRules {
  return { filler: config.skipFillerEpisodes, recap: config.skipRecapEpisodes };
}

/** What to say when skipping is on and there is nothing to go by. */
export function describeMissingMarks(
  answer: EpisodeMarksAnswer,
  rules: EpisodeSkipRules,
): string | null {
  if (!rules.filler && !rules.recap) return null;
  const what = !rules.recap ? "Filler" : rules.filler ? "Filler and recaps" : "Recaps";
  const verb = rules.recap ? "aren't" : "isn't";
  if (answer.kind === "unmatched") return `${what} ${verb} known for this show`;
  return answer.kind === "unavailable" ? `${what} could not be looked up` : null;
}

export function listedFromSource(episodes: readonly EpisodePickerOption[]) {
  return episodes.map((entry) => ({
    season: 1,
    episode: entry.index,
    number: entry.number,
    airDate: entry.airDate ?? entry.release?.airDate,
    mark: entry.mark,
  }));
}

function ownerKey(owner: EpisodeListOwner): string {
  return owner.kind === "source" ? `source-${owner.providerId}` : owner.kind;
}

/**
 * Every name this list of a title is known by, so a history row finds what a
 * search result saved. Seasons go by the TMDB id alone: one TMDB show can be
 * several AniList titles, each with its own list.
 */
function listKeys(title: EpisodeMarksTitle, owner: EpisodeListOwner): string[] {
  const { malId, anilistId } = title.externalIds ?? {};
  const names =
    owner.kind === "seasons"
      ? [`id-${title.id}`]
      : [
          `id-${title.id}`,
          ...(malId ? [`mal-${malId}`] : []),
          ...(anilistId ? [`anilist-${anilistId}`] : []),
        ];
  return names.map((name) => `${ownerKey(owner)}:${name}`);
}

/**
 * A list whose places are the show's own numbers holds for every source that
 * counts the same way. It answers for one whose list was never opened, such as
 * the source a history row was saved with after another one stepped in.
 */
const ANY_SOURCE: EpisodeListOwner = { kind: "source", providerId: "any" };

export class EpisodeMarksService {
  private readonly now: () => number;
  private readonly running = createKeyedJoiner<EpisodeMarksAnswer>({ whenAbandoned: "finish" });
  private readonly known = new Map<string, EpisodeMarks>();

  constructor(private readonly deps: EpisodeMarksServiceDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** What is already known. Reads the cache at most, never the network. */
  peek(title: EpisodeMarksTitle, owner: EpisodeListOwner): EpisodeMarks | null {
    const keys = listKeys(title, owner);
    if (owner.kind === "source") keys.push(...listKeys(title, ANY_SOURCE));
    for (const key of keys) {
      const marks = this.known.get(key) ?? this.deps.cache.marks.read(key)?.value;
      if (marks) return marks;
    }
    return null;
  }

  /** Marks for a source's own list, or a list counted from 1 like AniList's. */
  loadForList(
    title: EpisodeMarksTitle,
    owner: Exclude<EpisodeListOwner, { kind: "seasons" }>,
    listed: ReturnType<typeof listedFromSource> | readonly ListedEpisode[],
    sourceIds?: EpisodeMarksTitle["externalIds"],
  ): Promise<EpisodeMarksAnswer> {
    if (listed.length === 0) return Promise.resolve(UNMATCHED);
    const last = listed.at(-1);
    const key = `${ownerKey(owner)}:${title.id}:${listed.length}:${last?.number ?? last?.episode}`;
    return this.running.join(key, async () => {
      const answer = await this.matchList(title, listed, sourceIds);
      if (answer.kind === "known") {
        this.save(title, owner, answer.marks);
        if (listed.every((entry) => (entry.number ?? entry.episode) === entry.episode)) {
          this.save(title, ANY_SOURCE, answer.marks);
        }
        return answer;
      }
      const own = marksFromSource(listed);
      if (!own) return answer;
      this.save(title, owner, own);
      return { kind: "known", marks: own };
    });
  }

  /** Marks for a show counted in TMDB seasons; `title.id` is its TMDB id. */
  loadForSeasons(title: EpisodeMarksTitle): Promise<EpisodeMarksAnswer> {
    if (!isAnimeContent(title)) return Promise.resolve(NOT_ANIME);
    return this.running.join(`seasons:${title.id}`, async () => {
      const answer = await this.matchSeasons(title.id);
      if (answer.kind === "known") this.save(title, { kind: "seasons" }, answer.marks);
      return answer;
    });
  }

  private save(title: EpisodeMarksTitle, owner: EpisodeListOwner, marks: EpisodeMarks): void {
    for (const key of listKeys(title, owner)) {
      this.known.set(key, marks);
      this.deps.cache.marks.write(key, this.now(), marks);
    }
  }

  private async matchList(
    title: EpisodeMarksTitle,
    listed: readonly ListedEpisode[],
    sourceIds: EpisodeMarksTitle["externalIds"],
  ): Promise<EpisodeMarksAnswer> {
    const malId = await this.malIdOf(title, sourceIds);
    if (malId === undefined) return UNAVAILABLE;
    if (malId === null) return UNMATCHED;
    const rows = await this.list(malId);
    if (!rows) return UNAVAILABLE;
    const marks = matchSourceEpisodes(listed, rows, this.now());
    return marks ? { kind: "known", marks } : UNMATCHED;
  }

  private async matchSeasons(tmdbId: string): Promise<EpisodeMarksAnswer> {
    const found = await this.fresh(this.deps.cache.shows, tmdbId, IDENTITY_FRESH_MS, () =>
      this.deps.findShowEntries(tmdbId),
    );
    if (!found) return UNAVAILABLE;
    if (found.length === 0) return NOT_ANIME;
    const seasons = await this.deps.loadSeasons(tmdbId).catch(() => null);
    if (!seasons) return UNAVAILABLE;
    const [lists, entries] = await Promise.all([
      Promise.all(
        seasons.map((season) => this.deps.loadEpisodes(tmdbId, season).catch(() => null)),
      ),
      Promise.all(
        found.map(async ({ malId, season }) => ({ season, rows: await this.list(malId) })),
      ),
    ]);
    const listed = lists.flatMap(
      (episodes, index) =>
        episodes?.map((episode) => ({
          season: seasons[index] ?? 0,
          episode: episode.number,
          airDate: episode.airDate || undefined,
        })) ?? [],
    );
    const whole = entries.flatMap(({ season, rows }) => (rows ? [{ season, rows }] : []));
    if (whole.length < entries.length || lists.includes(null)) return UNAVAILABLE;
    const marks = matchSeasonEpisodes(listed, whole, this.now());
    return marks ? { kind: "known", marks } : UNMATCHED;
  }

  private async malIdOf(
    title: EpisodeMarksTitle,
    sourceIds: EpisodeMarksTitle["externalIds"],
  ): Promise<string | null | undefined> {
    const malId = title.externalIds?.malId ?? sourceIds?.malId;
    if (malId) return malId;
    const anilistId = title.externalIds?.anilistId ?? sourceIds?.anilistId;
    if (!anilistId) return null;
    const saved = this.deps.cache.malIds.read(anilistId);
    if (saved) return saved.value;
    const found = await this.deps.findMalId(anilistId).catch(() => undefined);
    if (found) this.deps.cache.malIds.write(anilistId, this.now(), found);
    return found;
  }

  /** MyAnimeList's whole list, or null. An old one is better than none when Jikan is down. */
  private async list(malId: string): Promise<readonly MarkedEpisodeRow[] | null> {
    const saved = this.deps.cache.lists.read(malId);
    if (saved) {
      const lastAired = Date.parse(saved.value.at(-1)?.airDate ?? "");
      const airing = saved.cachedAt - lastAired < AIRING_WINDOW_MS;
      const freshFor = airing ? AIRING_FRESH_MS : FINISHED_FRESH_MS;
      if (this.now() - saved.cachedAt < freshFor) return saved.value;
    }
    const answer = await this.deps.loadList(Number(malId)).catch(() => null);
    if (!answer?.complete) return saved?.value ?? null;
    this.deps.cache.lists.write(malId, this.now(), answer.episodes);
    return answer.episodes;
  }

  private async fresh<T>(
    cache: DurableJsonCache<T>,
    key: string,
    freshFor: number,
    load: () => Promise<T | undefined>,
  ): Promise<T | undefined> {
    const saved = cache.read(key);
    if (saved && this.now() - saved.cachedAt < freshFor) return saved.value;
    const found = await load().catch(() => undefined);
    if (found === undefined) return saved?.value;
    cache.write(key, this.now(), found);
    return found;
  }
}
