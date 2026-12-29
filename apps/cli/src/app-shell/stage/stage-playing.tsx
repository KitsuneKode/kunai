// Playing: a remote for the player, over the title's own picture
//
// The video is in another window, so this shows where it is, what comes next,
// and the keys. Nothing here moves except the time.

import { spokenEpisode } from "@/domain/media/spoken-episode";
import { MANAGED_MPV_CAPABILITIES } from "@/domain/playback/player-capabilities";
import type { AppCommandId } from "@/domain/session/command-list";
import { Box, Text, type DOMElement } from "ink";
import React from "react";

import { SKIPPED_KEY } from "../episode-notes";
import { MouseTarget, useMouseRegion } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import { FailoverBanner } from "../primitives/FailoverBanner";
import { failoverBannerModel } from "../primitives/FailoverBanner.model";
import { VOLUME_STEP } from "../remote-keys";
import { useShellCommandModeOpen } from "../shell-command-mode";
import { measureColumns, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import type { LoadingShellState, ShellAction } from "../types";
import {
  plainLanguages,
  plainQuality,
  plainSource,
  plainSubtitle,
  skippablePart,
  splitEpisodeLabel,
} from "./playback-facts";
import { StageArt, stageArtBeside } from "./stage-art";
import { StageHead } from "./stage-head";
import { StageButton, StageFact, StageHomeLink } from "./stage-parts";
import { StageTimeline } from "./stage-timeline";
import type { PlayerRemote } from "./use-player-remote";

/** What the keys on this screen cannot do with the player in use. */
function playerLimit(state: LoadingShellState): string | null {
  const player = state.playerCapabilities ?? MANAGED_MPV_CAPABILITIES;
  return player.observation === "detached" ? "Controls are in the player" : null;
}

/** Opened, but the player has not said where it is yet. One that never says is simply playing. */
function isStarting({ currentPosition, duration, playerCapabilities }: LoadingShellState): boolean {
  if (playerCapabilities?.observation === "detached") return false;
  return currentPosition === undefined || duration === undefined || !(duration > 0);
}

/** How long into an episode the screen still says what was skipped to get to it. */
const ARRIVED_SECONDS = 60;

function PlaybackLine({
  state,
  remote,
  width,
}: {
  readonly state: LoadingShellState;
  readonly remote: PlayerRemote | undefined;
  readonly width: number;
}) {
  // A live stream has no end to measure against.
  if (state.videoMeta?.liveStatus === "live") return null;
  const position = remote?.position ?? state.currentPosition;
  if (position === undefined || state.duration === undefined || !(state.duration > 0)) {
    return isStarting(state) ? <Text color={palette.textDim}>Waiting for the player</Text> : null;
  }
  return (
    <StageTimeline
      state={state}
      position={position}
      width={width}
      onGo={remote ? (to) => remote.move({ kind: "go", to }) : undefined}
    />
  );
}

export function StagePlaying({
  state,
  width,
  rows,
  favorite,
  art,
  trouble,
  canSkip,
  diagnostics,
  onShare,
  remote,
}: {
  readonly state: LoadingShellState;
  readonly width: number;
  readonly rows: number;
  readonly favorite: boolean;
  /** The wide picture, when it is not already behind the words. */
  readonly art?: string;
  readonly trouble?: string | null;
  readonly canSkip: boolean;
  readonly diagnostics: readonly { readonly label: string; readonly value: string }[];
  readonly onShare?: () => void;
  /** Absent when the player takes no orders. */
  readonly remote?: PlayerRemote;
}) {
  const covered = useShellCommandModeOpen();
  const page = React.useRef<DOMElement | null>(null);
  useMouseRegion(
    page,
    "playback:page",
    {
      onWheel: (direction) =>
        remote?.move({ kind: "volume", by: direction === "up" ? VOLUME_STEP : -VOLUME_STEP }),
    },
    { active: remote !== undefined && !covered },
  );
  /** What a click on a line does: the same as its command, when that can run now. */
  const opens = (id: AppCommandId & ShellAction) =>
    !covered &&
    state.onCommandAction &&
    state.commands?.some((command) => command.id === id && command.enabled)
      ? () => state.onCommandAction?.(id)
      : undefined;
  const roomy = rows >= 22;
  // The title and its line are above the picture, the timeline is below it.
  const { textWidth: beside, ...picture } = stageArtBeside(art, width, rows - (roomy ? 9 : 7));
  const textWidth = Math.min(beside, 84);
  const next =
    state.upNextLabel?.trim() && state.upNextLabel !== state.queueNextLabel
      ? splitEpisodeLabel(state.upNextLabel)
      : undefined;
  const notes = state.episodeNotes;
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
  const statusWidth =
    measureColumns(status) +
    (shareLabel ? shareLabel.length + 3 : 0) +
    "Home".length +
    3 +
    (remote?.said ? measureColumns(remote.said) + 3 : 0);
  const statusText = (
    <Text
      bold
      color={
        state.paused ? palette.text : state.bufferHealth === "buffering" ? palette.warn : palette.ok
      }
    >
      {status}
    </Text>
  );
  const limit = playerLimit(state);
  return (
    <Box
      ref={page}
      flexDirection="column"
      flexGrow={1}
      justifyContent="space-between"
      overflow="hidden"
    >
      <Box flexDirection="column" flexShrink={0}>
        <Box justifyContent="space-between" width={width}>
          <StageHead
            title={state.title}
            line={[state.subtitle, favorite ? "in favorites" : ""].filter(Boolean).join(", ")}
            width={Math.max(12, width - statusWidth - 2)}
            size={roomy ? 2 : 1}
          />
          <Box flexShrink={0} columnGap={3}>
            {remote?.said ? (
              <Text bold color={palette.text}>
                {remote.said}
              </Text>
            ) : null}
            <StageHomeLink active={!covered} />
            {onShare ? (
              <MouseTarget id="playback:share" lift active={!covered} onClick={onShare}>
                <Text color={palette.muted}>{shareLabel}</Text>
              </MouseTarget>
            ) : null}
            {trouble ? null : remote ? (
              <MouseTarget
                id="playback:pause"
                lift
                active={!covered}
                onClick={() => remote.move({ kind: "pause" })}
              >
                {statusText}
              </MouseTarget>
            ) : (
              statusText
            )}
          </Box>
        </Box>
        <Box justifyContent="space-between" width={width} marginTop={roomy ? 1 : 0}>
          <Box flexDirection="column">
            <StageFact
              label="Next"
              value={
                next
                  ? [
                      next.number,
                      next.name && spokenEpisode(next.name),
                      state.hasNextEpisode && notes?.nextMark,
                    ]
                      .filter(Boolean)
                      .join(", ")
                  : undefined
              }
              width={textWidth}
            />
            <StageFact label="Ahead" value={notes?.skipLine} width={textWidth} />
            <StageFact
              label={`Press ${SKIPPED_KEY}`}
              value={notes?.skippedLabel && `Plays ${notes.skippedLabel}`}
              width={textWidth}
              onPress={opens("play-skipped")}
            />
            {(state.currentPosition ?? 0) < ARRIVED_SECONDS && notes?.arrivedPast ? (
              <Text color={palette.muted}>{notes.arrivedPast}</Text>
            ) : null}
            <StageFact
              label="Queue"
              value={state.queueLabel}
              width={textWidth}
              onPress={opens("up-next")}
            />
            <StageFact
              label="Audio"
              value={plainLanguages(state.audioTrack)}
              width={textWidth}
              onPress={opens("audio")}
            />
            <StageFact
              label="Subtitles"
              value={plainSubtitle(state.subtitleTrack)}
              width={textWidth}
              onPress={opens("subtitle")}
            />
            <StageFact
              label="Quality"
              value={plainQuality(state.qualityLabel)}
              width={textWidth}
              onPress={opens("quality")}
            />
            <StageFact
              label="Source"
              value={plainSource(state.playbackSourceLine ?? state.providerName)}
              width={textWidth}
              onPress={opens("source")}
            />
            <StageFact
              label="Channel"
              value={
                state.videoMeta?.channelId
                  ? (state.videoMeta.channelTitle || "Uploads") + "  Ctrl+Y"
                  : state.videoMeta?.channelTitle
              }
              width={textWidth}
            />
            <StageFact
              label="Speed"
              value={remote && remote.speed !== 1 ? `${remote.speed}×` : null}
              width={textWidth}
              onPress={covered ? undefined : () => remote?.move({ kind: "speed", step: 0 })}
            />
            <StageFact
              label="Sleep"
              value={state.sleepLabel}
              width={textWidth}
              onPress={opens("sleep")}
            />
            <StageFact
              label="Together"
              value={state.togetherLabel}
              width={textWidth}
              onPress={opens("together")}
            />
            <StageFact
              label="Autoplay"
              value={
                state.stopAfterCurrent ? "Stops after this" : state.autoplayPaused ? "Off" : null
              }
              width={textWidth}
              onPress={opens(state.stopAfterCurrent ? "stop-after-current" : "toggle-autoplay")}
            />
            <StageFact
              label="Skipping"
              value={state.autoskipPaused ? "Off" : null}
              width={textWidth}
              onPress={opens("toggle-autoskip")}
            />
            {diagnostics.map((fact) => (
              <StageFact key={fact.label} {...fact} width={textWidth} />
            ))}
            {state.sourceToggleHint ? (
              <Text color={palette.muted}>{truncateLine(state.sourceToggleHint, textWidth)}</Text>
            ) : null}
            {limit ? <Text color={palette.muted}>{truncateLine(limit, textWidth)}</Text> : null}
          </Box>
          <StageArt {...picture} />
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
        <PlaybackLine state={state} remote={remote} width={width} />
      </Box>
    </Box>
  );
}
