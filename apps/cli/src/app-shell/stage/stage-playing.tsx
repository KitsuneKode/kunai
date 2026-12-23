// Playing: a remote for the player, over the title's own picture
//
// The video is in another window, so this shows where it is, what comes next,
// and the keys. Nothing here moves except the time.

import { spokenEpisode } from "@/domain/media/spoken-episode";
import { MANAGED_MPV_CAPABILITIES } from "@/domain/playback/player-capabilities";
import { formatTimestamp } from "@/services/continuation/history-progress";
import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import type { PosterResult } from "../poster-types";
import { FailoverBanner } from "../primitives/FailoverBanner";
import { failoverBannerModel } from "../primitives/FailoverBanner.model";
import { useShellCommandModeOpen } from "../shell-command-mode";
import { measureColumns, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { PosterOutput } from "../SixelPosterPane";
import type { LoadingShellState } from "../types";
import {
  buildTimeline,
  plainLanguages,
  plainQuality,
  plainSource,
  skippablePart,
  splitEpisodeLabel,
} from "./playback-facts";
import { StageHead } from "./stage-head";
import { StageButton, StageFact } from "./stage-parts";

/** What the keys on this screen cannot do with the player in use. */
function playerLimit(state: LoadingShellState): string | null {
  const player = state.playerCapabilities ?? MANAGED_MPV_CAPABILITIES;
  if (player.observation === "detached") return "Controls are in the player";
  return player.trackControl ? null : "Switching tracks needs mpv";
}

const RUN_GLYPH = { played: "━", part: "━", rest: "─" } as const;

/** Opened, but the player has not said where it is yet. One that never says is simply playing. */
function isStarting({ currentPosition, duration, playerCapabilities }: LoadingShellState): boolean {
  if (playerCapabilities?.observation === "detached") return false;
  return currentPosition === undefined || duration === undefined || !(duration > 0);
}

function TimelineBar({
  state,
  width,
}: {
  readonly state: LoadingShellState;
  readonly width: number;
}) {
  const { currentPosition, duration } = state;
  // A live stream has no end to measure against.
  if (state.videoMeta?.liveStatus === "live") return null;
  if (currentPosition === undefined || duration === undefined || !(duration > 0)) {
    if (!isStarting(state)) return null;
    return <Text color={palette.textDim}>Waiting for the player</Text>;
  }
  const left = `${formatTimestamp(Math.max(0, duration - currentPosition))} left`;
  if (plainModeEnabled()) {
    const share = Math.round((currentPosition / duration) * 100);
    return <Text>{`${formatTimestamp(currentPosition)}, ${share}%, ${left}`}</Text>;
  }
  const line = buildTimeline({
    position: currentPosition,
    duration,
    timing: state.skipTiming,
    width,
  });
  const colors = {
    played: palette.accent,
    part: palette.muted,
    rest: palette.lineStrong,
  };
  return (
    <Box flexDirection="column" flexShrink={0}>
      <Box justifyContent="space-between" width={width}>
        <Text bold color={palette.text}>
          {formatTimestamp(currentPosition)}
        </Text>
        <Text color={palette.muted}>{left}</Text>
      </Box>
      <Text>
        {line.runs.map((run, index) => (
          // eslint-disable-next-line react/no-array-index-key -- runs are positional
          <Text key={index} color={colors[run.kind]}>
            {RUN_GLYPH[run.kind].repeat(run.columns)}
          </Text>
        ))}
      </Text>
      {line.labels && width >= 50 ? <Text color={palette.muted}>{line.labels}</Text> : null}
    </Box>
  );
}

export function StagePlaying({
  state,
  width,
  rows,
  favorite,
  poster,
  trouble,
  canSkip,
  diagnostics,
  onShare,
}: {
  readonly state: LoadingShellState;
  readonly width: number;
  readonly rows: number;
  readonly favorite: boolean;
  /** Artwork beside the words, when it is not already behind them. */
  readonly poster?: PosterResult;
  readonly trouble?: string | null;
  readonly canSkip: boolean;
  readonly diagnostics: readonly { readonly label: string; readonly value: string }[];
  readonly onShare?: () => void;
}) {
  const covered = useShellCommandModeOpen();
  const roomy = rows >= 22;
  const image = poster && poster.kind !== "none" && width >= 76 ? poster : undefined;
  const textWidth = Math.min(image ? width - image.cols - 4 : width, 84);
  const next = state.upNextLabel?.trim() ? splitEpisodeLabel(state.upNextLabel) : undefined;
  const part = canSkip ? skippablePart(state.skipTiming, state.currentPosition) : null;
  const status = state.paused
    ? "Paused"
    : state.bufferHealth === "buffering"
      ? "Buffering"
      : state.videoMeta?.liveStatus === "live"
        ? "Live"
        : isStarting(state)
          ? "Starting"
          : "Playing";
  const shareLabel = onShare ? "Share" : "";
  const statusWidth = measureColumns(status) + (shareLabel ? shareLabel.length + 3 : 0);
  const limit = playerLimit(state);
  return (
    <Box flexDirection="column" flexGrow={1} justifyContent="space-between" overflow="hidden">
      <Box flexDirection="column" flexShrink={0}>
        <Box justifyContent="space-between" width={width}>
          <StageHead
            title={state.title}
            line={[state.subtitle, favorite ? "in favorites" : ""].filter(Boolean).join(", ")}
            width={Math.max(12, width - statusWidth - 2)}
            size={roomy ? 2 : 1}
          />
          <Box flexShrink={0} columnGap={3}>
            {onShare ? (
              <MouseTarget id="playback:share" active={!covered} onClick={onShare}>
                <Text color={palette.muted}>{shareLabel}</Text>
              </MouseTarget>
            ) : null}
            {trouble ? null : (
              <Text bold color={state.bufferHealth === "buffering" ? palette.warn : palette.ok}>
                {status}
              </Text>
            )}
          </Box>
        </Box>
        <Box justifyContent="space-between" marginTop={roomy ? 1 : 0}>
          <Box flexDirection="column">
            <StageFact
              label="Next"
              value={
                next
                  ? [next.number, next.name && spokenEpisode(next.name)].filter(Boolean).join(", ")
                  : undefined
              }
              width={textWidth}
            />
            <StageFact label="Audio" value={plainLanguages(state.audioTrack)} width={textWidth} />
            <StageFact label="Subtitles" value={state.subtitleTrack} width={textWidth} />
            <StageFact label="Quality" value={plainQuality(state.qualityLabel)} width={textWidth} />
            <StageFact
              label="Source"
              value={plainSource(state.playbackSourceLine ?? state.providerName)}
              width={textWidth}
            />
            <StageFact label="Channel" value={state.videoMeta?.channelTitle} width={textWidth} />
            <StageFact
              label="Autoplay"
              value={
                state.stopAfterCurrent ? "stops after this" : state.autoplayPaused ? "off" : null
              }
              width={textWidth}
            />
            <StageFact
              label="Skipping"
              value={state.autoskipPaused ? "off" : null}
              width={textWidth}
            />
            {diagnostics.map((fact) => (
              <StageFact key={fact.label} {...fact} width={textWidth} />
            ))}
            {state.sourceToggleHint ? (
              <Text color={palette.muted}>{truncateLine(state.sourceToggleHint, textWidth)}</Text>
            ) : null}
            {limit ? <Text color={palette.muted}>{truncateLine(limit, textWidth)}</Text> : null}
          </Box>
          {image ? <PosterOutput poster={image} /> : null}
        </Box>
      </Box>
      <Box flexDirection="column" flexShrink={0} rowGap={roomy ? 1 : 0}>
        {state.failover ? <FailoverBanner model={failoverBannerModel(state.failover)} /> : null}
        {trouble && !state.failover ? (
          <Box flexDirection="column">
            <Text bold color={palette.dangerText}>
              {truncateLine(plainModeEnabled() ? `Warning: ${trouble}` : trouble, width)}
            </Text>
            <StageButton keyLabel="r" press="r" label="Try again" />
          </Box>
        ) : part ? (
          <StageButton keyLabel="b" press="b" label={`Skip ${part}`} />
        ) : null}
        <TimelineBar state={state} width={width} />
      </Box>
    </Box>
  );
}
