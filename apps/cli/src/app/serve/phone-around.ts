import type { Container } from "@/container";
import {
  describeFillerCount,
  type EpisodeMarks,
  type EpisodePosition,
} from "@/domain/media/episode-marks";
import { skipInAvailability } from "@/domain/playback/episode-skip";
import {
  resolveEpisodeAvailability,
  toEpisodeNavigationState,
} from "@/domain/playback/playback-policy";
import type { EpisodePickerOption, TitleInfo } from "@/domain/types";
import {
  describeMissingMarks,
  listedFromSource,
  skipRulesFrom,
  type EpisodeListOwner,
  type EpisodeMarksAnswer,
} from "@/services/catalog/EpisodeMarksService";

import type { PhoneCatalog } from "./phone-library";
import type { PhoneAround, PhoneMarks } from "./phone-types";

/** A series as the page shows it: a source's own list, or TMDB's seasons under a bare number. */
export type PhoneEpisodeList = {
  readonly title: TitleInfo;
  readonly source?: {
    readonly providerId: string;
    readonly options: readonly EpisodePickerOption[];
  };
};

type Deps = Pick<Container, "config" | "episodeMarks">;

const ownerOf = ({ source }: PhoneEpisodeList): EpisodeListOwner =>
  source ? { kind: "source", providerId: source.providerId } : { kind: "seasons" };

const refOf = ({ season, episode }: EpisodePosition) => ({ season, episode });

/** The filler and recap marks of a list. It can take a few seconds, so the page asks on its own. */
export async function phoneMarks(
  { episodeMarks, config }: Deps,
  list: PhoneEpisodeList,
): Promise<PhoneMarks> {
  const { title, source } = list;
  const answer: EpisodeMarksAnswer = source
    ? await episodeMarks.loadForList(
        title,
        { kind: "source", providerId: source.providerId },
        listedFromSource(source.options),
        source.options[0]?.externalIds,
      )
    : await episodeMarks.loadForSeasons(title);
  const marks: EpisodeMarks | null =
    answer.kind === "known"
      ? answer.marks
      : answer.kind === "unavailable"
        ? episodeMarks.peek(title, ownerOf(list))
        : null;
  return {
    marks: (marks?.episodes ?? []).flatMap(({ season, episode, mark }) =>
      mark ? [{ season, episode, mark }] : [],
    ),
    count: describeFillerCount(marks) ?? undefined,
    missing: marks ? undefined : (describeMissingMarks(answer, skipRulesFrom(config)) ?? undefined),
  };
}

/**
 * The episodes either side of one, across seasons: what is out, and what the
 * skip settings leave in. It goes by the marks known now and waits for none.
 */
export async function phoneAround(
  { episodeMarks, config }: Deps,
  catalog: Pick<PhoneCatalog, "seasons" | "episodes">,
  list: PhoneEpisodeList,
  ref: EpisodePosition,
): Promise<PhoneAround> {
  const { title, source } = list;
  const raw = await resolveEpisodeAvailability({
    title,
    currentEpisode: refOf(ref),
    isAnime: source !== undefined,
    animeEpisodeCount: source?.options.length,
    animeEpisodes: source?.options,
    loaders: {
      // Specials come before the first season and lead nowhere.
      loadSeasons: async (id) => (ref.season === 0 ? [0] : catalog.seasons(id)),
      loadEpisodes: catalog.episodes,
    },
  });
  const listed = source && new Set(source.options.map(({ index }) => index));
  const next = skipInAvailability(
    raw,
    {
      marks: episodeMarks.peek(title, ownerOf(list)),
      rules: skipRulesFrom(config),
      now: Date.now(),
    },
    (at) => (listed && !listed.has(at.episode) ? null : refOf(at)),
  );
  const { skipNote, skipped, nextUnavailableReason } = toEpisodeNavigationState("series", next, {
    isAnime: source !== undefined,
  });
  return {
    before: raw.previousEpisode ? refOf(raw.previousEpisode) : undefined,
    after: next.nextEpisode ? refOf(next.nextEpisode) : undefined,
    mark: next.nextMark,
    note: skipped && !next.nextEpisode ? nextUnavailableReason : skipNote,
    skipped: skipped && refOf(skipped.first),
  };
}
