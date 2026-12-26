// What the screen after playback says and offers
//
// Pure: session state and catalog facts in, one view out. The screen only
// arranges it.

import { resolveCatalogPosterUrl } from "@/domain/catalog/resolve-catalog-poster-url";
import type { TitleDetail } from "@/domain/catalog/title-detail";
import type { PostPlayState } from "@/domain/playback/post-play-state";
import { formatTimestamp } from "@/services/continuation/history-progress";

import { type EpisodeNotes, withSkippedKey } from "./episode-notes";
import { formatRuntimeMinutes, minutesLeftLabel } from "./human-time";
import { resolveKeybinding, resolvePostPlaybackBindingResult } from "./keybinding-runtime";
import { resolvePostPlayContinueResult } from "./post-play-footer-actions";
import type { PlaybackRecommendationRailItem } from "./types";

// ── Hero kind ─────────────────────────────────────────────────────────────────

export type PostPlayHeroKind =
  | "external-handoff"
  | "did-not-start"
  | "stopped-early"
  | "mid-series"
  | "caught-up"
  | "season-finale"
  | "movie-complete"
  | "series-complete";

// ── Action rows ───────────────────────────────────────────────────────────────

export type PostPlayActionRow = {
  readonly id: string;
  readonly label: string;
  readonly primary: boolean;
  /** Exact queue row when `id` is `queue-next` — never re-peek at resolve time. */
  readonly queueEntryId?: string;
};

// ── Discovery card ────────────────────────────────────────────────────────────

export type PostPlayDiscoveryCard = {
  readonly id: string;
  readonly index: number; // 1-based for display
  readonly title: string;
  readonly reason: string; // "2023, film", or the channel
  readonly posterUrl?: string;
};

// ── Series-complete celebration ───────────────────────────────────────────────

export type PostPlayCelebration = {
  readonly statLine: string; // "28 episodes, 2 seasons"
  readonly watchTimeLine?: string;
};

// ── Next-Up hero (body centerpiece) ───────────────────────────────────────────

export type PostPlayNextUpHero = {
  /** "next-episode" = binge the current series; "queue" = cross-title queue head. */
  readonly kind: "next-episode" | "queue" | "next-season";
  readonly label: string;
  readonly meta: string;
};

// ── Progress bar (season / series) ───────────────────────────────────────────

export type PostPlayProgressBar = {
  readonly watched: number;
  readonly total: number;
  readonly percent: number;
  /** Human-readable elapsed/total or season progress label. */
  readonly label: string;
};

// ── Full view ─────────────────────────────────────────────────────────────────

export type PostPlayView = {
  readonly heroKind: PostPlayHeroKind;
  /** What just happened, in a few words. */
  readonly heroLabel: string;
  /** Subtitle below the hero ("next broadcast · Thu 23:00 · in 3d", etc.) */
  readonly heroSub?: string;
  readonly progressBar?: PostPlayProgressBar;
  readonly actions: readonly PostPlayActionRow[];
  readonly discoveryHeading: string;
  readonly discovery: readonly PostPlayDiscoveryCard[];
  readonly nextUpHero?: PostPlayNextUpHero;
  /** What Next goes past because of the skip settings, and the key that plays it. */
  readonly skipLine?: string;
  readonly celebration?: PostPlayCelebration;
};

// ── Input ─────────────────────────────────────────────────────────────────────

export type BuildPostPlayViewProps = {
  readonly title: string;
  readonly episodeLabel: string;
  readonly nextEpisodeLabel?: string;
  readonly episodeNotes?: EpisodeNotes;
  /**
   * Head of the cross-title queue, if any. Surfaced as Up Next only when there is
   * no episode-chain next (series finished / movie), mirroring resolveNextUp's
   * Netflix-like policy: binge the current series first, else play the queue.
   */
  readonly queueNextLabel?: string;
  /** Exact queue row id snapped with `queueNextLabel` from one `peekNext()`. */
  readonly queueNextEntryId?: string;
  readonly resumeLabel?: string;
  /** Where playback stopped, in seconds. Pairs with `episodeDurationSeconds`. */
  readonly resumePositionSeconds?: number;
  /** Runtime of what was just playing, in seconds, when the player reported one. */
  readonly episodeDurationSeconds?: number;
  readonly postPlayState: PostPlayState;
  readonly recommendations?: readonly PlaybackRecommendationRailItem[];
  readonly totalEpisodes?: number;
  readonly currentSeason?: number;
  readonly titleDetail?: TitleDetail;
  readonly autoplayPaused?: boolean;
  /** Already on the watchlist. The save action is a toggle, so offering it would remove the title. */
  readonly saved?: boolean;
  /** Pre-formatted personal watch-time line; omitted when disabled or below threshold. */
  readonly watchTimeSummary?: string;
  /** Catalog structure — films use movie-complete, never episode-count progress. */
  readonly titleType?: import("@/domain/types").ContentType;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * How far into what was just playing. Undefined unless the player reported a
 * usable runtime: a season count answers a different question and reads as
 * playback progress.
 */
function buildTimeProgressBar(
  positionSeconds: number | undefined,
  durationSeconds: number | undefined,
): PostPlayProgressBar | undefined {
  if (positionSeconds === undefined || durationSeconds === undefined) return undefined;
  if (!Number.isFinite(positionSeconds) || !Number.isFinite(durationSeconds)) return undefined;
  if (durationSeconds <= 0 || positionSeconds < 0) return undefined;
  const clamped = Math.min(positionSeconds, durationSeconds);
  const percent = Math.round((clamped / durationSeconds) * 100);
  return {
    watched: Math.round(clamped),
    total: Math.round(durationSeconds),
    percent,
    label: timeLeft(durationSeconds - clamped),
  };
}

/** "36 min left". A film's credits still count, so nothing here says "done". */
function timeLeft(seconds: number): string {
  return minutesLeftLabel(seconds) ?? "Less than a minute left";
}

function buildUpNextMeta(props: BuildPostPlayViewProps): string {
  const { titleDetail, autoplayPaused, episodeNotes } = props;
  return [
    episodeNotes?.nextMark,
    formatRuntimeMinutes(titleDetail?.runtimeMinutes),
    autoplayPaused ? "autoplay off" : undefined,
  ]
    .filter(Boolean)
    .join(", ");
}

// The current series first, else the head of the queue across titles.
function buildNextUpHero(
  props: BuildPostPlayViewProps,
  variant: "next-episode" | "next-season" | "queue-only",
): PostPlayNextUpHero | undefined {
  const { nextEpisodeLabel, queueNextLabel, autoplayPaused } = props;
  if (variant !== "queue-only" && nextEpisodeLabel) {
    return {
      kind: variant === "next-season" ? "next-season" : "next-episode",
      label: nextEpisodeLabel,
      meta: buildUpNextMeta(props),
    };
  }
  if (queueNextLabel) {
    return {
      kind: "queue",
      label: queueNextLabel,
      meta: ["from your queue", autoplayPaused ? "autoplay off" : undefined]
        .filter(Boolean)
        .join(", "),
    };
  }
  return undefined;
}

/** Primary action when a queue head is advertised on complete / caught-up screens. */
function buildQueueNextAction(queueNextEntryId: string): PostPlayActionRow {
  return {
    id: "queue-next",
    label: "Play queued",
    primary: true,
    queueEntryId: queueNextEntryId,
  };
}

function withQueueNextPrimary(
  props: BuildPostPlayViewProps,
  actions: readonly PostPlayActionRow[],
): readonly PostPlayActionRow[] {
  const { queueNextLabel, queueNextEntryId } = props;
  if (!queueNextLabel || !queueNextEntryId) return actions;
  return [
    buildQueueNextAction(queueNextEntryId),
    ...actions.map((action) => (action.primary ? { ...action, primary: false } : action)),
  ];
}

function buildDiscovery(
  recs: readonly PlaybackRecommendationRailItem[],
): readonly PostPlayDiscoveryCard[] {
  return recs.slice(0, 3).map((rec, i) => {
    const reason =
      rec.channelTitle ??
      [rec.year, rec.type === "movie" ? "film" : "series"].filter(Boolean).join(", ");
    const posterUrl = resolveCatalogPosterUrl(rec.posterPath, { tmdbSize: "w185" }) ?? undefined;
    return { id: rec.id, index: i + 1, title: rec.title, reason, posterUrl };
  });
}

/** What the picks have in common. They load late, so none is the usual start. */
function discoveryHeading(recs: readonly PlaybackRecommendationRailItem[]): string {
  return recs[0]?.pickReason ?? "Watch next";
}

// ── Main builder ──────────────────────────────────────────────────────────────

export function buildPostPlayView(props: BuildPostPlayViewProps): PostPlayView {
  const view = buildPostPlaySurface(props);
  const { kind } = props.postPlayState;
  // Only where Next is the question: not after a stop, and not when nothing started.
  const asksNext = !props.resumeLabel && kind !== "did-not-start" && kind !== "external-handoff";
  const { skipLine, skippedLabel } = props.episodeNotes ?? {};
  return asksNext && skipLine
    ? { ...view, skipLine: withSkippedKey(skipLine, skippedLabel) }
    : view;
}

function buildPostPlaySurface(props: BuildPostPlayViewProps): PostPlayView {
  const {
    resumeLabel,
    postPlayState,
    recommendations = [],
    totalEpisodes,
    currentSeason,
    titleDetail,
    resumePositionSeconds,
    episodeDurationSeconds,
  } = props;

  const isMovie = props.titleType === "movie" || titleDetail?.type === "movie";
  const discovery = buildDiscovery(recommendations);

  if (postPlayState.kind === "external-handoff") {
    const playerName =
      postPlayState.player === "vlc"
        ? "VLC"
        : postPlayState.player === "mpv"
          ? "mpv-android"
          : "an Android player";
    return {
      heroKind: "external-handoff",
      heroLabel: `Opened in ${playerName}`,
      heroSub: "Kunai can't see how far you get there.",
      actions: [
        {
          id: "try-again",
          label: "Open again",
          primary: true,
        },
        {
          id: "source",
          label: "Sources",
          primary: false,
        },
        {
          id: "fallback",
          label: "Next source",
          primary: false,
        },
        {
          id: "search",
          label: "Search",
          primary: false,
        },
      ],
      discoveryHeading: discoveryHeading(recommendations),
      discovery,
    };
  }

  // ── did-not-start ────────────────────────────────────────────────────────
  if (postPlayState.kind === "did-not-start") {
    return {
      heroKind: "did-not-start",
      heroLabel: "Playback didn't start",
      heroSub: "Not marked as watched.",
      actions: [
        {
          id: "try-again",
          label: "Try again",
          primary: true,
        },
        {
          id: "fallback",
          label: "Next source",
          primary: false,
        },
        {
          id: "source",
          label: "Sources",
          primary: false,
        },
        {
          id: "search",
          label: "Search",
          primary: false,
        },
      ],
      discoveryHeading: discoveryHeading(recommendations),
      discovery,
    };
  }

  // ── stopped early ────────────────────────────────────────────────────────
  if (resumeLabel) {
    const bar = buildTimeProgressBar(resumePositionSeconds, episodeDurationSeconds);
    return {
      heroKind: "stopped-early",
      heroLabel: resumePositionSeconds
        ? `Stopped at ${formatTimestamp(resumePositionSeconds)}`
        : "Stopped",
      // Where you stopped, not how far into the season you are. Films get one
      // too — the season bar never applied to them.
      progressBar: bar,
      actions: [
        {
          id: "resume",
          label: "Resume",
          primary: true,
        },
        ...(isMovie
          ? []
          : [
              {
                id: "episodes",
                label: "Episodes",
                primary: false,
              },
            ]),
        {
          id: "replay",
          label: "Replay",
          primary: false,
        },
      ],
      discoveryHeading: discoveryHeading(recommendations),
      discovery,
    };
  }

  // ── movie complete ───────────────────────────────────────────────────────
  // (did-not-start is handled by an earlier return, so kind is already narrowed.)
  if (isMovie) {
    return {
      heroKind: "movie-complete",
      nextUpHero: buildNextUpHero(props, "queue-only"),
      heroLabel: `You finished ${props.title}`,
      actions: withQueueNextPrimary(props, [
        {
          id: "search",
          label: "Search",
          primary: true,
        },
        {
          id: "replay",
          label: "Replay",
          primary: false,
        },
      ]),
      discoveryHeading: discoveryHeading(recommendations),
      discovery,
      // Movies have no episode chain, but a queued title can still be Up Next.
    };
  }

  // ── mid-series ───────────────────────────────────────────────────────────
  if (postPlayState.kind === "mid-series") {
    return {
      heroKind: "mid-series",
      nextUpHero: buildNextUpHero(props, "next-episode"),
      heroLabel: "Episode finished",
      actions: [
        {
          id: "next",
          label: "Next episode",
          primary: true,
        },
        {
          id: "episodes",
          label: "Episodes",
          primary: false,
        },
        {
          id: "copy-share-link",
          label: "Share",
          primary: false,
        },
        {
          id: "replay",
          label: "Replay",
          primary: false,
        },
      ],
      discoveryHeading: discoveryHeading(recommendations),
      discovery,
    };
  }

  // ── caught-up ────────────────────────────────────────────────────────────
  if (postPlayState.kind === "caught-up") {
    const airLine = postPlayState.nextAirDate
      ? `Next episode ${postPlayState.nextAirDate}`
      : undefined;
    return {
      heroKind: "caught-up",
      nextUpHero: buildNextUpHero(props, "queue-only"),
      heroLabel: "You're caught up",
      heroSub: airLine,
      actions: withQueueNextPrimary(props, [
        ...(props.saved
          ? []
          : [{ id: "bookmark" as const, label: "Save to watchlist", primary: true }]),
        {
          id: "calendar",
          label: "Calendar",
          primary: props.saved === true,
        },
        {
          id: "search",
          label: "Search",
          primary: false,
        },
      ]),
      discoveryHeading: discoveryHeading(recommendations),
      discovery,
      // Caught up on this series, but a queued title can still be Up Next now.
    };
  }

  // ── season-finale ────────────────────────────────────────────────────────
  if (postPlayState.kind === "season-finale") {
    const seasonLabel = currentSeason ? `Season ${currentSeason}` : "Season";

    return {
      heroKind: "season-finale",
      nextUpHero: buildNextUpHero(
        props,
        postPlayState.hasNextSeason ? "next-season" : "queue-only",
      ),
      heroLabel: `${seasonLabel} finished`,
      actions: postPlayState.hasNextSeason
        ? [
            {
              id: "next-season",
              label: "Next season",
              primary: true,
            },
            {
              id: "episodes",
              label: "Episodes",
              primary: false,
            },
          ]
        : withQueueNextPrimary(props, [
            {
              id: "search",
              label: "Search",
              primary: false,
            },
            {
              id: "episodes",
              label: "Episodes",
              primary: false,
            },
          ]),
      discoveryHeading: discoveryHeading(recommendations),
      discovery,
    };
  }

  // ── series-complete ──────────────────────────────────────────────────────
  // postPlayState.kind === "series-complete"
  const seasons = titleDetail?.seasonCount ?? currentSeason;
  const episodes = titleDetail?.episodeCount ?? totalEpisodes;
  const seriesMeta = [
    episodes ? `${episodes} episodes` : undefined,
    seasons && seasons > 1 ? `${seasons} seasons` : undefined,
  ]
    .filter(Boolean)
    .join(", ");

  const celebration: PostPlayCelebration = {
    statLine: seriesMeta,
    watchTimeLine: props.watchTimeSummary,
  };

  return {
    heroKind: "series-complete",
    nextUpHero: buildNextUpHero(props, "queue-only"),
    heroLabel: `You finished ${props.title}`,
    heroSub: seriesMeta || undefined,
    celebration,
    actions: withQueueNextPrimary(props, [
      {
        id: "search",
        label: "Search",
        primary: false,
      },
      {
        id: "copy-share-link",
        label: "Share",
        primary: false,
      },
      {
        id: "replay",
        label: "Replay",
        primary: false,
      },
    ]),
    discoveryHeading: discoveryHeading(recommendations),
    discovery,
    // No episode chain remains, but a queued title can still be Up Next.
  };
}

/** Post-play choices that should return to the playback bootstrap surface immediately. */
export function isPostPlayPlaybackRestartResult(
  result: import("./types").PlaybackShellResult,
): boolean {
  if (typeof result === "object" && result !== null && result.type === "play-queue-entry") {
    return true;
  }
  if (typeof result !== "string") return false;
  return (
    result === "resume" ||
    result === "replay" ||
    result === "next" ||
    result === "play-skipped" ||
    result === "previous" ||
    result === "next-season" ||
    result === "recover" ||
    result === "recompute" ||
    result === "fallback"
  );
}

export function isPostPlayConfirmInput(input: string, key: { readonly return?: boolean }): boolean {
  return Boolean(key.return) || input === "\r" || input === "\n";
}

export type PostPlayUnhandledInputContext = {
  readonly blockedByOverlay?: boolean;
  readonly postPlayStateKind: PostPlayState["kind"];
  readonly selectedActionAvailable: boolean;
  readonly recommendationCount: number;
  /**
   * Context for the `post-continue` accelerator so the live key resolves to the
   * same action the footer advertises (resume / next / next-season). Default
   * false keeps legacy callers mapping `n` to `next` in mid-series.
   */
  readonly canResume?: boolean;
  readonly hasNextSeason?: boolean;
  /**
   * Exact advertised queue row for complete / caught-up (and queue-only finale)
   * screens. When set, Enter/`n` claim this id — never a later peekNext head.
   */
  readonly queueNextEntryId?: string;
};

export type PostPlayUnhandledInputResult =
  | { readonly type: "run-selected-action" }
  | { readonly type: "recommendation"; readonly index: number }
  | { readonly type: "recommendation-actions"; readonly index: number }
  | { readonly type: "shell-result"; readonly result: import("./types").PlaybackShellResult };

export function resolvePostPlayUnhandledInput(
  input: string,
  key: { readonly return?: boolean; readonly ctrl?: boolean; readonly meta?: boolean },
  context: PostPlayUnhandledInputContext,
): PostPlayUnhandledInputResult | null {
  if (context.blockedByOverlay) return null;
  if (isPostPlayConfirmInput(input, key)) {
    if (context.postPlayStateKind === "series-complete" && !context.selectedActionAvailable) {
      return context.recommendationCount > 0 ? { type: "recommendation", index: 0 } : null;
    }
    return context.selectedActionAvailable ? { type: "run-selected-action" } : null;
  }
  const binding = resolveKeybinding(["postPlayback"], input, key);
  if (binding?.id === "post-continue") {
    // Queue-backed complete / caught-up (and queue-only season finales) advertise
    // Play queued as the primary verb — `n` must claim that same snapped id.
    if (
      context.queueNextEntryId &&
      (context.postPlayStateKind === "series-complete" ||
        context.postPlayStateKind === "caught-up" ||
        (context.postPlayStateKind === "season-finale" && !context.hasNextSeason))
    ) {
      return {
        type: "shell-result",
        result: { type: "play-queue-entry", queueEntryId: context.queueNextEntryId },
      };
    }
    // Resolve `n` through the shared continue policy so the key matches the
    // footer label exactly (resume / next-season / no-op) instead of always
    // firing a bare `next` that dead-ends at season/series boundaries.
    const continueResult = resolvePostPlayContinueResult(context.postPlayStateKind, {
      canResume: context.canResume ?? false,
      hasNextSeason: context.hasNextSeason ?? false,
    });
    return continueResult ? { type: "shell-result", result: continueResult } : null;
  }
  const bindingResult = binding ? resolvePostPlaybackBindingResult(binding) : null;
  if (binding && bindingResult) {
    // Bookmark/watchlist only makes sense while caught up on an airing series.
    if (binding.id === "post-watchlist" && context.postPlayStateKind !== "caught-up") return null;
    // Replay / fallback / source / diagnostics / search are valid accelerators in
    // every post-play state (the footer advertises source + replay in mid-series),
    // so they are no longer gated to `did-not-start`. `history` was always global;
    // these match it. State-specific availability is enforced by the footer + the
    // action list, not by silently dropping the key here.
    return { type: "shell-result", result: bindingResult };
  }
  if (context.postPlayStateKind === "did-not-start") {
    return null;
  }
  if (input === "1" || input === "2" || input === "3") {
    const index = Number(input) - 1;
    return index < context.recommendationCount ? { type: "recommendation", index } : null;
  }
  const actionIndex = input === "!" ? 0 : input === "@" ? 1 : input === "#" ? 2 : -1;
  if (actionIndex >= 0 && actionIndex < context.recommendationCount) {
    return { type: "recommendation-actions", index: actionIndex };
  }
  return null;
}

/** Maps a highlighted post-play action row to the shell result PlaybackPhase expects. */
export function resolvePostPlayMenuAction(
  action: PostPlayActionRow,
): import("./types").PlaybackShellResult | null {
  switch (action.id) {
    case "try-again":
    case "replay":
      return "replay";
    case "fallback":
      return "fallback";
    case "source":
      return "source";
    case "search":
      return "search";
    case "resume":
      return "resume";
    case "next":
      return "next";
    case "queue-next":
      return action.queueEntryId
        ? { type: "play-queue-entry", queueEntryId: action.queueEntryId }
        : null;
    case "episodes":
      return "pick-episode";
    case "next-season":
      return "next-season";
    case "bookmark":
      return "bookmark";
    case "copy-share-link":
      return "share";
    case "calendar":
      return "calendar";
    default:
      return null;
  }
}
