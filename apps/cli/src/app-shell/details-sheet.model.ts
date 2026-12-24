// Pure view-model for the rich details sheet
//
// Merges an instant SEED (already-loaded SearchResult fields — header + synopsis
// with no network) with the optional fetched TitleDetail (gap-fill: studio, cast,
// seasons, trailer, links), plus history + availability, into typed sections each
// carrying a `loading` flag so the renderer can skeleton only the unresolved parts.

import type { TitleDetail, TitleLink } from "@/domain/catalog/title-detail";
import { resolveContentKind, type ContentKind } from "@/domain/media/content-kind";
import { spokenSeasonEpisode } from "@/domain/media/spoken-episode";
import { sanitizeTerminalText } from "@/domain/text-display";
import { isFinished } from "@/services/continuation/history-progress";
import type { HistoryProgress } from "@/services/storage/storage-read-models";

export type DetailsSheetSeed = {
  readonly contentKind?: ContentKind;
  readonly title: string;
  readonly type: "movie" | "series";
  readonly year?: string;
  readonly score?: number;
  readonly posterUrl?: string;
  readonly genres?: readonly string[];
  readonly synopsis?: string;
  readonly episodeCount?: number;
  /** "Video", then channel, length, views and age, for something on YouTube. */
  readonly videoFacts?: readonly string[];
};

export type DetailsSheetHistory = {
  readonly season?: number;
  readonly episode?: number;
  readonly positionSeconds: number;
  readonly durationSeconds?: number;
  readonly completed: boolean;
};

export type DetailsSheetAvailability = {
  readonly providers: readonly string[];
  readonly offline: boolean;
  readonly subs: readonly string[];
};

export type DetailsSheetModel = {
  readonly header: {
    readonly title: string;
    readonly posterUrl?: string;
    readonly metaLine: string;
    /** What it is, and with it the colour of the page. */
    readonly kind: ContentKind;
    readonly score?: number;
    readonly genres: readonly string[];
    readonly statusLabel?: string;
  };
  readonly synopsis: { readonly loading: boolean; readonly text: string };
  readonly facts: {
    readonly loading: boolean;
    readonly studio?: string;
    readonly episodes?: string;
    readonly runtime?: string;
    readonly contentRating?: string;
  };
  readonly your: {
    readonly progressLabel?: string;
    readonly providers: readonly string[];
    readonly offline: boolean;
    readonly subs: readonly string[];
  };
  readonly cast: { readonly loading: boolean; readonly names: readonly string[] };
  readonly seasons: {
    readonly loading: boolean;
    readonly items: readonly {
      readonly season: number;
      readonly label: string;
      readonly episodes?: number;
    }[];
    /** Set for an AniList entry: one run counted from 1, whatever `items` says. */
    readonly aired?: number;
  };
  readonly links: { readonly items: readonly TitleLink[] };
  readonly trailerUrl?: string;
  /** User-visible catalog/season gap-fill failure; absence means the fetch is pending or succeeded. */
  readonly detailError?: string;
};

function statusLabel(status: TitleDetail["status"] | undefined): string | undefined {
  if (!status || status === "unknown") return undefined;
  if (status === "airing") return "airing now";
  if (status === "between-seasons") return "between seasons";
  if (status === "upcoming") return "not out yet";
  return "complete";
}

function progressLabel(history: DetailsSheetHistory | null): string | undefined {
  if (!history) return undefined;
  const code =
    history.season && history.episode ? spokenSeasonEpisode(history.season, history.episode) : null;
  if (isFinished(history as HistoryProgress)) return [code, "watched"].filter(Boolean).join(", ");
  const pct =
    history.durationSeconds && history.durationSeconds > 0
      ? `${Math.min(100, Math.round((history.positionSeconds / history.durationSeconds) * 100))}%`
      : null;
  return [code, pct ?? "started"].filter(Boolean).join(", ");
}

export function buildDetailsSheet(input: {
  readonly seed: DetailsSheetSeed;
  readonly detail: TitleDetail | null;
  readonly history: DetailsSheetHistory | null;
  readonly availability: DetailsSheetAvailability | null;
  readonly detailError?: string;
}): DetailsSheetModel {
  const { seed, detail, history, availability, detailError } = input;
  const detailSettled = detail !== null || detailError !== undefined;
  const score = detail?.score ?? seed.score;
  const genres = detail?.genres ?? seed.genres ?? [];
  const status = statusLabel(detail?.status);
  const kind = seed.contentKind ?? resolveContentKind(detail ?? { type: seed.type }, "series");
  const typeLabel =
    kind === "video"
      ? "Video"
      : kind === "anime"
        ? "Anime"
        : seed.type === "movie"
          ? "Film"
          : "Series";
  const titleFacts = [
    typeLabel,
    seed.year !== undefined ? sanitizeTerminalText(seed.year) : undefined,
    typeof score === "number" ? `★${score.toFixed(1)}` : undefined,
    // A film that is out is simply a film; only a series can still be going.
    seed.type === "movie" ? undefined : status,
  ];
  const metaLine = (seed.videoFacts ?? titleFacts).filter(Boolean).join(", ");

  const episodeCount = detail?.episodeCount ?? seed.episodeCount;
  const episodes =
    episodeCount !== undefined && !seed.videoFacts
      ? `${episodeCount} ${episodeCount === 1 ? "episode" : "episodes"}${detail?.seasonCount ? `, ${detail.seasonCount} ${detail.seasonCount === 1 ? "season" : "seasons"}` : ""}`
      : undefined;
  const synopsisText = detail?.synopsis ?? seed.synopsis ?? "";

  // Every string below came from TMDB or a provider — sanitize at the model
  // boundary so no render site can emit CSI/OSC/C0 bytes verbatim.
  return {
    header: {
      title: sanitizeTerminalText(seed.title),
      posterUrl: detail?.artwork?.poster ?? seed.posterUrl,
      metaLine: sanitizeTerminalText(metaLine),
      kind: kind === "series" && seed.type === "movie" ? "movie" : kind,
      score,
      genres: genres.slice(0, 4).map(sanitizeTerminalText),
      statusLabel: status,
    },
    synopsis: {
      loading: !detailSettled && !seed.synopsis,
      text: sanitizeTerminalText(synopsisText),
    },
    facts: {
      loading: !detailSettled,
      studio: detail?.studios?.slice(0, 2).map(sanitizeTerminalText).join(", ") || undefined,
      episodes,
      runtime: detail?.runtimeMinutes ? `${detail.runtimeMinutes} min` : undefined,
      contentRating: detail?.contentRating ? sanitizeTerminalText(detail.contentRating) : undefined,
    },
    your: {
      progressLabel: progressLabel(history),
      providers: (availability?.providers ?? []).map(sanitizeTerminalText),
      offline: availability?.offline ?? false,
      subs: (availability?.subs ?? []).map(sanitizeTerminalText),
    },
    cast: {
      loading: !detailSettled,
      names: (detail?.cast ?? []).slice(0, 8).map((member) => sanitizeTerminalText(member.name)),
    },
    seasons: {
      loading: !detailSettled,
      items: (detail?.seasons ?? []).map((season) => ({
        season: season.season,
        label: sanitizeTerminalText(season.name ?? `Season ${season.season}`),
        episodes: season.episodeCount,
      })),
      aired: detail?.airedEpisodes,
    },
    links: {
      items: (detail?.externalLinks ?? []).map((link) => ({
        ...link,
        // The renderer displays only the label; the opener validates the raw
        // target. Sanitizing a target can silently open a different URL.
        label: sanitizeTerminalText(link.label),
      })),
    },
    trailerUrl: detail?.trailerUrl,
    detailError,
  };
}

export function buildDetailsFetchErrorSheet(input: {
  readonly seed: DetailsSheetSeed;
  readonly history: DetailsSheetHistory | null;
  readonly availability: DetailsSheetAvailability | null;
}): DetailsSheetModel {
  return buildDetailsSheet({
    ...input,
    detail: null,
    detailError: "Could not load the episodes. Check your connection, then open Details again",
  });
}
