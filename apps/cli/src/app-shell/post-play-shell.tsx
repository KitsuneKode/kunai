// After playback: what comes next, large, and a few things to do instead
//
// Everything said here is worked out in post-play-view.ts. Arrows pick an
// action, Enter runs it, a click does both.

import { PressRow } from "@/app-shell/mouse/PickRow";
import type { TitleDetail } from "@/domain/catalog/title-detail";
import type { ContentKind } from "@/domain/media/content-kind";
import type { PostPlayState } from "@/domain/playback/post-play-state";
import type { ContentType } from "@/domain/types";
import { Box, Text } from "ink";
import React from "react";

import type { EpisodeNotes } from "./episode-notes";
import { resolveSeasonAwarePosterUrl } from "./media-art";
import { reducedMotionEnabled } from "./motion-policy";
import { plainModeEnabled } from "./plain-mode";
import {
  buildPostPlayView,
  type PostPlayDiscoveryCard,
  type PostPlayHeroKind,
  type PostPlayView,
} from "./post-play-view";
import type { PictureSlot } from "./poster-types";
import { useFrameTick } from "./primitives/SakuraPetal";
import { ViewportResizeGate } from "./shell-primitives";
import { measureColumns, truncateLine } from "./shell-text";
import { palette } from "./shell-theme";
import { PosterOutput } from "./SixelPosterPane";
import { splitEpisodeLabel } from "./stage/playback-facts";
import { StageArt, stageArtBeside } from "./stage/stage-art";
import { StageBackdrop, supportsStageBackdrop } from "./stage/stage-backdrop";
import { StageHead, stageHeadroom } from "./stage/stage-head";
import { StageActions, StageBar, stageMargin } from "./stage/stage-parts";
import { useStageMounted } from "./stage/stage-store";
import type { PlaybackRecommendationRailItem } from "./types";
import { usePosterPreview } from "./use-poster-preview";
import { useViewportPolicy } from "./use-viewport-policy";

export type PostPlayShellProps = {
  title: string;
  episodeLabel: string;
  nextEpisodeLabel?: string;
  episodeNotes?: EpisodeNotes;
  queueNextLabel?: string;
  /** Exact queue row id snapped with `queueNextLabel` from one `peekNext()`. */
  queueNextEntryId?: string;
  resumeLabel?: string;
  resumePositionSeconds?: number;
  /** Runtime reported by the player for the episode or video. */
  episodeDurationSeconds?: number;
  postPlayState: PostPlayState;
  recommendations?: readonly PlaybackRecommendationRailItem[];
  totalEpisodes?: number;
  currentSeason?: number;
  /** Catalog structure: anime films keep kind anime with type movie. */
  titleType?: ContentType;
  contentKind?: ContentKind;
  posterUrl?: string;
  nextEpisodeThumbUrl?: string;
  titleDetail?: TitleDetail;
  autoplayPaused?: boolean;
  saved?: boolean;
  selectedActionIndex?: number;
  /** A click on an action. Absent: actions answer to keys only. */
  onRunAction?: (index: number) => void;
  /** Personal watch time for a finished series. */
  watchTimeSummary?: string;
  /** Something covers this screen, so its picture and mouse targets stand down. */
  covered?: boolean;
};

const FINISHED: ReadonlySet<PostPlayHeroKind> = new Set(["movie-complete", "series-complete"]);

/** The large line, what stands above it, and the one under it. */
export function postPlayHeadline(
  view: PostPlayView,
  title: string,
  episodeLabel: string,
): { readonly above: string; readonly title: string; readonly line: string } {
  const next = view.nextUpHero;
  const finished = FINISHED.has(view.heroKind);
  if (!next) {
    const lines = view.celebration
      ? [view.celebration.statLine, view.celebration.watchTimeLine]
      : [view.heroSub];
    const line = lines.filter(Boolean).join(". ");
    // The title itself is the large line: it earned it.
    if (finished) return { above: "You finished", title, line };
    const what = [title, episodeLabel.toLowerCase()].filter(Boolean).join(", ");
    return { above: view.heroKind === "caught-up" ? title : what, title: view.heroLabel, line };
  }
  const { number, name } = splitEpisodeLabel(next.label);
  return {
    above: finished
      ? view.heroLabel
      : view.heroKind === "season-finale"
        ? `${title}, ${view.heroLabel.toLowerCase()}`
        : title,
    title: name ?? number ?? next.label,
    line: [name ? number : undefined, next.meta].filter(Boolean).join(", "),
  };
}

const FINISH_STEPS = 18;
const FINISH_STEP_MS = 40;

/** The bar reaches the end once, and flowers. Then it is still. */
function FinishLine({ width, active }: { readonly width: number; readonly active: boolean }) {
  const tick = useFrameTick(active, FINISH_STEP_MS, FINISH_STEPS);
  const left = reducedMotionEnabled() ? 0 : 1 - tick / FINISH_STEPS;
  return (
    <Box columnGap={1}>
      <StageBar share={1 - left ** 3} width={width} />
      <Text color={palette.accent}>{left <= 0 ? "✿" : " "}</Text>
    </Box>
  );
}

const PICK_SLOTS = [
  "postplay-discovery-0",
  "postplay-discovery-1",
  "postplay-discovery-2",
] as const satisfies readonly PictureSlot[];

function PickPoster({
  card,
  slot,
  rows,
  columns,
}: {
  readonly card: PostPlayDiscoveryCard;
  readonly slot: PictureSlot;
  readonly rows: number;
  readonly columns: number;
}) {
  const { poster } = usePosterPreview(card.posterUrl, {
    rows,
    cols: columns,
    enabled: Boolean(card.posterUrl),
    variant: "preview",
    allowSixel: false,
    placementSlot: slot,
  });
  return (
    <Box
      width={columns}
      height={rows}
      flexShrink={0}
      overflow="hidden"
      backgroundColor={poster.kind === "none" ? palette.surfaceElevated : undefined}
    >
      {poster.kind === "none" ? null : <PosterOutput poster={poster} />}
    </Box>
  );
}

function Picks({
  view,
  width,
  posterRows,
}: {
  readonly view: PostPlayView;
  readonly width: number;
  /** Zero when the rows are needed for words. */
  readonly posterRows: number;
}) {
  const { discovery } = view;
  if (discovery.length === 0) return null;
  const columns = Math.floor((width + 2) / discovery.length) - 2;
  const posterColumns = Math.round((posterRows * 4) / 3);
  return (
    <Box flexDirection="column" flexShrink={0} marginTop={1}>
      <Text bold color={palette.textDim}>
        {view.discoveryHeading}
      </Text>
      <Box
        flexDirection={posterRows > 0 ? "row" : "column"}
        columnGap={2}
        marginTop={posterRows > 0 ? 1 : 0}
      >
        {discovery.map((card, index) => (
          <PressRow key={card.id} id={`post-play:pick:${card.index}`} keyHint={String(card.index)}>
            {posterRows > 0 ? (
              <Box width={columns} columnGap={2}>
                <PickPoster
                  card={card}
                  slot={PICK_SLOTS[index] ?? PICK_SLOTS[0]}
                  rows={posterRows}
                  columns={posterColumns}
                />
                <Box flexDirection="column">
                  <PickName card={card} width={columns - posterColumns - 2} />
                  <Text color={palette.muted}>
                    {truncateLine(card.reason, columns - posterColumns - 2)}
                  </Text>
                </Box>
              </Box>
            ) : (
              <Box>
                <PickName card={card} width={width} />
                <Text color={palette.muted}>
                  {truncateLine(
                    card.reason ? `  ${card.reason}` : "",
                    Math.max(0, width - measureColumns(card.title) - 3),
                  )}
                </Text>
              </Box>
            )}
          </PressRow>
        ))}
      </Box>
    </Box>
  );
}

function PickName({
  card,
  width,
}: {
  readonly card: PostPlayDiscoveryCard;
  readonly width: number;
}) {
  return (
    <Text color={palette.text}>
      <Text bold>{card.index}</Text>
      {`  ${truncateLine(card.title, Math.max(4, width - 3))}`}
    </Text>
  );
}

export const PostPlayShell = React.memo(function PostPlayShell({
  selectedActionIndex = 0,
  onRunAction,
  posterUrl: titlePosterUrl,
  nextEpisodeThumbUrl,
  covered = false,
  ...props
}: PostPlayShellProps) {
  const { columns, rows } = useViewportPolicy("playback");
  const plain = plainModeEnabled();
  const width = Math.max(20, columns - 2 - (plain ? 0 : stageMargin(columns) * 2));
  const space = rows - 3;
  const roomy = space >= 24;
  const view = buildPostPlayView(props);
  const headline = postPlayHeadline(view, props.title, props.episodeLabel);

  useStageMounted(!covered);
  const backdrop = supportsStageBackdrop();
  const posterUrl = resolveSeasonAwarePosterUrl({
    titleDetail: props.titleDetail,
    season: props.currentSeason,
    fallbackPosterUrl: titlePosterUrl,
  });
  const artwork = nextEpisodeThumbUrl ?? props.titleDetail?.artwork?.backdrop ?? posterUrl;
  const headroom = roomy ? stageHeadroom(space, 0.14) : 0;
  const showsPosters =
    !plain && width >= 90 && space >= 28 && view.discovery.some((card) => card.posterUrl);
  // The picks take a heading, a gap and three lines, or a row of posters.
  const picks = space < 16 || view.discovery.length === 0 ? 0 : showsPosters ? 9 : 5;
  const { textWidth, ...picture } = stageArtBeside(
    backdrop ? undefined : artwork,
    width,
    space - headroom - picks,
  );

  return (
    <ViewportResizeGate kind="playback">
      <StageBackdrop url={artwork} look="after" columns={columns} rows={rows} active={!covered} />
      <Box flexDirection="column" flexGrow={1} justifyContent="space-between" overflow="hidden">
        <Box width={width} justifyContent="space-between" paddingTop={headroom} flexShrink={0}>
          <Box flexDirection="column" width={textWidth}>
            <StageHead {...headline} width={textWidth} size={roomy ? 3 : 2} />
            {view.skipLine ? (
              <Text color={palette.muted}>{truncateLine(view.skipLine, textWidth)}</Text>
            ) : null}
            {view.progressBar ? (
              <Box>
                <StageBar
                  share={view.progressBar.percent / 100}
                  width={Math.max(8, Math.min(34, textWidth - 16))}
                  tint={props.contentKind}
                />
                <Text color={palette.textDim}>{`  ${view.progressBar.label}`}</Text>
              </Box>
            ) : null}
            {FINISHED.has(view.heroKind) && !plain ? (
              <FinishLine width={Math.max(8, Math.min(34, textWidth - 4))} active={!covered} />
            ) : null}
            <Box marginTop={1} flexDirection="column">
              <StageActions
                id="post-play:action"
                labels={view.actions.map((action) => action.label)}
                selected={selectedActionIndex}
                active={!covered && onRunAction !== undefined}
                onRun={(index) => onRunAction?.(index)}
              />
            </Box>
          </Box>
          <StageArt {...picture} active={!covered} />
        </Box>
        {space >= 16 ? <Picks view={view} width={width} posterRows={showsPosters ? 6 : 0} /> : null}
      </Box>
    </ViewportResizeGate>
  );
});
