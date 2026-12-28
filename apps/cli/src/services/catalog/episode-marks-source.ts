// Where a screen gets the filler and recap marks of the episodes it shows

import type { Container } from "@/container";
import type { EpisodeMarks } from "@/domain/media/episode-marks";
import type { EpisodePickerOption } from "@/domain/types";
import {
  listedFromSource,
  type EpisodeListOwner,
  type EpisodeMarksAnswer,
  type EpisodeMarksTitle,
} from "@/services/catalog/EpisodeMarksService";

export type EpisodeMarksSource = {
  /** Changes when another list of episodes is meant. */
  readonly key: string;
  /** What is saved already. Never waits. */
  readonly peek: () => EpisodeMarks | null;
  /** Runs beside the screen. Null when nothing can be said for sure. */
  readonly load: () => Promise<EpisodeMarks | null>;
};

type MarksContainer = Pick<Container, "episodeMarks" | "connectivity">;

function sourceOf(
  { episodeMarks, connectivity }: MarksContainer,
  title: EpisodeMarksTitle,
  owner: EpisodeListOwner,
  size: number,
  ask: () => Promise<EpisodeMarksAnswer>,
): EpisodeMarksSource {
  const peek = () => episodeMarks.peek(title, owner);
  return {
    key: [owner.kind, title.id, size].join(":"),
    peek,
    async load() {
      if (!connectivity.isOnline()) return peek();
      const answer = await ask();
      if (answer.kind === "known") return answer.marks;
      return answer.kind === "unavailable" ? peek() : null;
    },
  };
}

const plainList = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ season: 1, episode: index + 1 }));

/** For the episode lists you pick from: the source's own list, or TMDB's seasons. */
export function pickerMarksSource(
  container: MarksContainer & Pick<Container, "stateManager">,
  listed: readonly EpisodePickerOption[] | undefined,
  count: number,
): EpisodeMarksSource | null {
  const { currentTitle, mode, provider, currentAnimeEpisodes } = container.stateManager.getState();
  if (!currentTitle || currentTitle.type !== "series" || mode === "youtube") return null;
  const { episodeMarks } = container;
  if (mode !== "anime") {
    return sourceOf(container, currentTitle, { kind: "seasons" }, 0, () =>
      episodeMarks.loadForSeasons(currentTitle),
    );
  }
  const own = listed ?? currentAnimeEpisodes;
  const list = own?.length ? listedFromSource(own) : plainList(count);
  const owner = { kind: "source", providerId: provider } as const;
  return sourceOf(container, currentTitle, owner, list.length, () =>
    episodeMarks.loadForList(currentTitle, owner, list, own?.[0]?.externalIds),
  );
}

/** How a title page numbers the episodes it shows. */
export type TitlePageEpisodes = {
  /** Numbered from 1 to the end without seasons, the way anime sources do it. */
  readonly oneRun: boolean;
  readonly aired: number | undefined;
  readonly tmdbId: string | undefined;
};

export function titlePageMarksSource(
  container: MarksContainer,
  title: EpisodeMarksTitle,
  { oneRun, aired, tmdbId }: TitlePageEpisodes,
): EpisodeMarksSource | null {
  const { episodeMarks } = container;
  if (oneRun) {
    if (!aired) return null;
    const owner = { kind: "catalog" } as const;
    return sourceOf(container, title, owner, aired, () =>
      episodeMarks.loadForList(title, owner, plainList(aired)),
    );
  }
  if (!tmdbId) return null;
  const show = { ...title, id: tmdbId };
  return sourceOf(container, show, { kind: "seasons" }, 0, () => episodeMarks.loadForSeasons(show));
}
