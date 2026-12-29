import { requestAppShutdown } from "@/app/session/shutdown-request";
import { MANAGED_MPV_CAPABILITIES } from "@/domain/playback/player-capabilities";
import { getRuntimeMemoryLine } from "@/services/diagnostics/runtime-memory";
import { useInput } from "ink";
import React from "react";

import type { AppCommandId } from "./commands";
import { momentForLoading } from "./companion-moment";
import { CompanionCueHost } from "./CompanionHost";
import { useLoadingElapsed as useElapsed } from "./hooks/use-loading-elapsed";
import { isUndoKey } from "./keybinding-runtime";
import { buildLoadingFooterActions } from "./loading-shell-model";
import {
  getLoadingShellTimerPolicy,
  getProviderResolveWaitPresentation,
  isPlaybackSupervisionOperation,
  normalizeLoadingIssue,
  shouldShowStallRecoveryPrompt,
  stallRecoveryPromptDetail,
} from "./loading-shell-runtime";
import { resolveSeasonAwarePosterUrl } from "./media-art";
import { plainModeEnabled, plainTimerAllowed } from "./plain-mode";
import { buildPlaybackRecoveryViewModel } from "./playback-recovery-view-model";
import {
  applyPlaybackShellInputEffect,
  resolvePlaybackShellInput,
  type PlaybackShellInputContext,
} from "./playback-shell-input";
import { useRootContentSuspended } from "./RootContentSuspension";
import { useShellCommandModeOpen } from "./shell-command-mode";
import { ShellFrame } from "./shell-frame";
import { StageBackdrop, supportsStageBackdrop } from "./stage/stage-backdrop";
import { StageBroken, StageFinding } from "./stage/stage-finding";
import { StageNext } from "./stage/stage-next";
import { StageFact, stageMargin } from "./stage/stage-parts";
import { StagePlaying } from "./stage/stage-playing";
import { useStageMounted } from "./stage/stage-store";
import { usePlayerRemote, type SendMove } from "./stage/use-player-remote";
import type { FooterAction, LoadingShellState, ShellPanelLine } from "./types";
import { usePlayerKeyRequests } from "./use-player-key-requests";
import { useDebouncedViewportPolicy } from "./use-viewport-policy";

const MEMORY_PANEL_AUTO_HIDE_MS = 8_000;

function useRuntimeMemoryLine(refreshMs: number | null): string {
  const [memoryLine, setMemoryLine] = React.useState(() =>
    refreshMs === null ? "" : getRuntimeMemoryLine(),
  );

  React.useEffect(() => {
    if (refreshMs === null || !plainTimerAllowed("functional")) {
      setMemoryLine("");
      return undefined;
    }

    setMemoryLine(getRuntimeMemoryLine());
    const timer = setInterval(() => {
      setMemoryLine(getRuntimeMemoryLine());
    }, refreshMs);
    return () => clearInterval(timer);
  }, [refreshMs]);

  return memoryLine;
}

function useRuntimeHealthLine(
  refreshMs: number | null,
  getRuntimeHealth: (() => ShellPanelLine | undefined) | undefined,
): ShellPanelLine | undefined {
  // Hold the latest getter in a ref so the polling effect depends only on
  // refreshMs. The getter is rebuilt inline every parent render (and the parent
  // re-renders on every playback stats tick), so depending on its identity
  // would tear down and restart the interval constantly.
  const getRuntimeHealthRef = React.useRef(getRuntimeHealth);
  React.useEffect(() => {
    getRuntimeHealthRef.current = getRuntimeHealth;
  });

  const [healthLine, setHealthLine] = React.useState<ShellPanelLine | undefined>(() =>
    refreshMs === null ? undefined : getRuntimeHealth?.(),
  );

  React.useEffect(() => {
    if (refreshMs === null || !plainTimerAllowed("functional")) {
      setHealthLine(undefined);
      return undefined;
    }

    setHealthLine(getRuntimeHealthRef.current?.());
    const timer = setInterval(() => {
      setHealthLine(getRuntimeHealthRef.current?.());
    }, refreshMs);
    return () => clearInterval(timer);
  }, [refreshMs]);

  return healthLine;
}

/**
 * Playback keys live in a child of the frame because `ShellFrame` is what knows
 * whether the `/` palette is open, and it shares that through context to its
 * children only. A hook called from `LoadingShell` itself sits above that
 * provider, always reads "closed", and lets every letter typed into the palette
 * fire its playback key (`q` stops, `n` skips) behind it.
 */
function PlaybackShellInput({
  input,
  counting,
  onCancel,
  onChannel,
  onUndo,
  onToggleMemory,
}: {
  readonly input: PlaybackShellInputContext;
  /** Something starts by itself in a moment: Enter starts it now, Esc stops it. */
  readonly counting: boolean;
  readonly onCancel?: () => void;
  readonly onChannel?: () => void;
  readonly onUndo?: () => void;
  readonly onToggleMemory: () => void;
}) {
  const commandModeOpen = useShellCommandModeOpen();
  const suspended = useRootContentSuspended();
  usePlayerKeyRequests(input, onToggleMemory);

  useInput((key, modifiers) => {
    if (commandModeOpen || suspended) return;
    if ((key === "c" && modifiers.ctrl) || key === "\x03") {
      requestAppShutdown({ reason: "SIGINT", exitCode: 130 });
      return;
    }
    if (modifiers.ctrl && key === "y" && onChannel) return onChannel();
    if (counting && modifiers.return) return input.handlers.onNext?.();
    if (modifiers.escape && (input.cancellable || counting) && onCancel) return onCancel();
    // Only with Ctrl: a bare z is the sleep timer here.
    if (modifiers.ctrl && isUndoKey(key, modifiers) && onUndo) {
      onUndo();
      return;
    }

    const effect = resolvePlaybackShellInput(key, modifiers, input);
    if (!effect) return;

    applyPlaybackShellInputEffect(effect, input.handlers, onToggleMemory);
  });

  return null;
}

export const LoadingShell = React.memo(function LoadingShell({
  state,
  onCancel,
  onStop,
  onRecover,
  onReloadSubtitles,
  onNext,
  onPrevious,
  onSkipSegment,
  onMove,
  onPickStreams: _onPickStreams,
  onPickEpisode,
  onPickSource,
  onPickQuality,
  onReturnToSearch,
  onToggleAutoplay,
  onToggleAutoskip,
  onStopAfterCurrent,
  onToggleFavorite,
  isFavorite,
  onFallback,
  onChannel,
  onUndo,
  onPaletteCommand,
}: {
  state: LoadingShellState;
  onCancel?: () => void;
  onStop?: () => void;
  onRecover?: () => void;
  onReloadSubtitles?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onSkipSegment?: () => void;
  onMove?: SendMove;
  onPickStreams?: () => void;
  onPickEpisode?: () => void;
  onPickSource?: () => void;
  onPickQuality?: () => void;
  onReturnToSearch?: () => void;
  onToggleAutoplay?: () => void;
  onToggleAutoskip?: () => void;
  onStopAfterCurrent?: () => void;
  /** Resolves to the message to flash, so add and remove read differently. */
  onToggleFavorite?: () => Promise<string | void> | string | void;
  /** Read at render, so the marker follows the list rather than a local copy. */
  isFavorite?: () => boolean;
  onFallback?: () => void;
  /** `z` while an undo strip is live; a silent no-op when nothing is journaled. */
  onChannel?: () => void;
  onUndo?: () => void;
  /** Fires when a command is picked from this surface's `/` palette. */
  onPaletteCommand?: (commandId: AppCommandId) => void;
}) {
  const [memoryPanelVisible, setMemoryPanelVisible] = React.useState(false);
  // Forces a frame after a toggle: `isFavorite` reads through to the list, so
  // the marker only moves once something asks for a new frame.
  const [, setFavoriteTick] = React.useState(0);
  const memoryPanelPinned = Boolean(state.showMemory && memoryPanelVisible);

  const supervisingPlayback = isPlaybackSupervisionOperation(state.operation);
  const rootContentSuspended = useRootContentSuspended();
  const waitingForPlayback =
    !supervisingPlayback && !rootContentSuspended && !buildPlaybackRecoveryViewModel(state);
  const elapsed = useElapsed(waitingForPlayback);
  // Runtime diagnostics are on demand, so hidden health data does not poll or
  // repaint behind ordinary playback feedback.
  const timerPolicy = getLoadingShellTimerPolicy({
    operation: state.operation,
    memoryPanelVisible,
    runtimeHealthVisible: memoryPanelVisible,
    offscreen: rootContentSuspended,
  });
  const memoryLine = useRuntimeMemoryLine(timerPolicy.memoryRefreshMs);
  const runtimeHealthLine = useRuntimeHealthLine(
    timerPolicy.runtimeHealthRefreshMs,
    state.getRuntimeHealth,
  );
  const loadingViewport = useDebouncedViewportPolicy("playback");
  React.useEffect(() => {
    if (memoryPanelPinned || !plainTimerAllowed("decorative")) return undefined;
    if (!memoryPanelVisible) return undefined;
    const timer = setTimeout(() => {
      setMemoryPanelVisible(false);
    }, MEMORY_PANEL_AUTO_HIDE_MS);
    return () => clearTimeout(timer);
  }, [memoryPanelPinned, memoryPanelVisible]);

  const isPlaying = state.operation === "playing";
  const canOpenSourcePicker = Boolean(state.hasStreamCandidates) && Boolean(onPickSource);
  const loadingIssue = normalizeLoadingIssue(state.latestIssue);
  const playbackTroubleActive =
    isPlaying && (state.bufferHealth === "stalled" || Boolean(loadingIssue));
  // Recovery surface only applies before/around playback start, not while a
  // healthy stream is playing (that path has its own buffer badge + controls).
  const recoveryView = !isPlaying ? buildPlaybackRecoveryViewModel(state) : null;

  const handleToggleFavorite = React.useCallback(() => {
    if (!onToggleFavorite) return;
    void (async () => {
      try {
        await onToggleFavorite();
      } finally {
        // Bumped even when the toggle threw: the local list write happens first,
        // so the marker may well have moved regardless.
        setFavoriteTick((tick) => tick + 1);
      }
    })();
  }, [onToggleFavorite]);

  const remote = usePlayerRemote({
    send: isPlaying && !state.autoNext ? onMove : undefined,
    position: state.currentPosition,
    duration: state.duration,
  });
  const move = remote?.move;

  const playbackInputHandlers = React.useMemo(
    () => ({
      onCancel,
      onStop,
      onRecover,
      onReloadSubtitles,
      onNext,
      onPrevious,
      onSkipSegment,
      onMove: move,
      onPickEpisode,
      onPickSource,
      onPickQuality,
      onReturnToSearch,
      onToggleAutoplay,
      onToggleAutoskip,
      onStopAfterCurrent,
      onToggleFavorite: onToggleFavorite ? handleToggleFavorite : undefined,
      onFallback,
      onCommandAction: state.onCommandAction,
    }),
    [
      onCancel,
      onStop,
      onRecover,
      onReloadSubtitles,
      onNext,
      onPrevious,
      onSkipSegment,
      move,
      onPickEpisode,
      onPickSource,
      onPickQuality,
      onReturnToSearch,
      onToggleAutoplay,
      onToggleAutoskip,
      onStopAfterCurrent,
      onToggleFavorite,
      handleToggleFavorite,
      onFallback,
      state.onCommandAction,
    ],
  );

  const playbackInput: PlaybackShellInputContext = {
    operation: state.operation,
    cancellable: Boolean(state.cancellable),
    fallbackAvailable: Boolean(state.fallbackAvailable),
    canOpenSourcePicker,
    recoveryViewActive: Boolean(recoveryView),
    playbackTroubleActive,
    duration: state.duration,
    handlers: playbackInputHandlers,
  };
  const { columns, rows } = loadingViewport;
  const isWide = loadingViewport.breakpoint === "wide";
  const companionMoment = momentForLoading({
    operation: state.operation,
    stage: state.stage,
    hasPoster: isWide && Boolean(state.posterUrl),
    rows: loadingViewport.rows,
    failed: recoveryView !== null,
    issue: state.problem?.cause,
    elapsed,
  });
  const plain = plainModeEnabled();
  const width = Math.max(20, columns - 2 - (plain ? 0 : stageMargin(columns) * 2));
  const stageRows = Math.max(1, rows - 3);
  const backdrop = supportsStageBackdrop();
  const onScreen = !rootContentSuspended;
  useStageMounted(onScreen);
  const posterUrl = resolveSeasonAwarePosterUrl({
    titleDetail: state.titleDetail,
    season: state.currentSeason,
    fallbackPosterUrl: state.posterUrl,
  });
  const artwork = state.titleDetail?.artwork?.backdrop ?? posterUrl;
  const picture = (state.autoNext ? state.nextEpisodeThumbUrl : undefined) ?? artwork;

  const waitPresentation = getProviderResolveWaitPresentation({
    elapsedSeconds: elapsed,
    fallbackAvailable: state.fallbackAvailable,
    latestIssue: loadingIssue,
  });
  // Nothing to fall back to and nothing to cancel: say so, or the wait never ends.
  const showStallPrompt = shouldShowStallRecoveryPrompt({
    operation: state.operation,
    elapsedSeconds: elapsed,
    cancellable: Boolean(state.cancellable),
    fallbackAvailable: state.fallbackAvailable === true,
  });
  const notice = showStallPrompt
    ? `Source not responding. ${stallRecoveryPromptDetail({
        canOpenDiagnostics: Boolean(state.onCommandAction),
      })}`
    : recoveryView
      ? recoveryView.state.title
      : waitPresentation.tone === "warning"
        ? waitPresentation.message
        : null;
  const canRetry = Boolean(onRecover) && recoveryView?.state.kind === "error";
  const diagnostics = memoryPanelVisible
    ? [
        ...(!isPlaying && state.trace ? [{ label: "Trace", value: state.trace }] : []),
        ...(memoryLine ? [{ label: "Memory", value: memoryLine }] : []),
        ...(runtimeHealthLine
          ? [{ label: runtimeHealthLine.label, value: runtimeHealthLine.detail ?? "" }]
          : []),
      ]
    : [];

  const footerActions = [
    ...(canRetry
      ? [{ key: "r", label: "try again", action: "recover", primary: true } as const]
      : []),
    ...buildLoadingFooterActions(state),
  ].map((action: FooterAction) => ({
    ...action,
    disabled:
      action.disabled ||
      (action.action === "command-mode" && (!state.commands?.length || !state.onCommandAction)) ||
      (action.action === "provider" && !state.onCommandAction) ||
      (action.action === "source" && !canOpenSourcePicker) ||
      (action.action === "quality" && !onPickQuality) ||
      (action.action === "toggle-autoplay" && !onToggleAutoplay) ||
      (action.action === "quit" && !(isPlaying ? onStop : state.cancellable && onCancel)) ||
      (action.action === "fallback" && !onFallback),
  }));
  const canShare =
    isPlaying &&
    Boolean(state.onCommandAction) &&
    state.commands?.some((command) => command.id === "share" && command.enabled) === true;

  return (
    <ShellFrame
      eyebrow="playback"
      title={state.title}
      subtitle={state.subtitle ?? ""}
      contentOnlyChrome
      stage
      footerTask={isPlaying ? "Playback" : waitPresentation.footerTask}
      footerActions={footerActions}
      footerMode={state.footerMode ?? "detailed"}
      commands={state.commands ?? []}
      letterKeysHandledExternally
      escapeAction={null}
      onFooterAction={(action) => {
        if (action.key === "Esc") return onCancel?.();
        const shiftedFallback = action.key === "Shift+F";
        const effect = resolvePlaybackShellInput(
          shiftedFallback ? "F" : action.key,
          { shift: shiftedFallback },
          playbackInput,
        );
        if (effect)
          applyPlaybackShellInputEffect(effect, playbackInputHandlers, () =>
            setMemoryPanelVisible((visible) => !visible),
          );
      }}
      onResolve={(action) => {
        if (action === "memory") {
          setMemoryPanelVisible((visible) => !visible);
          return;
        }
        state.onCommandAction?.(action);
      }}
      localTitles={state.paletteTitleSource}
      onTitlePick={state.onPaletteTitlePick}
      onPaletteCommand={onPaletteCommand}
    >
      <PlaybackShellInput
        input={playbackInput}
        counting={Boolean(state.autoNext)}
        onCancel={onCancel}
        onChannel={onChannel}
        onUndo={onUndo}
        onToggleMemory={() => setMemoryPanelVisible((visible) => !visible)}
      />
      <StageBackdrop
        url={picture}
        look={state.autoNext ? "after" : isPlaying ? "title" : "heavy"}
        columns={columns}
        rows={rows}
        active={onScreen}
      />
      {state.autoNext ? (
        <StageNext
          notice={state.autoNext}
          title={state.title}
          width={width}
          rows={stageRows}
          art={onScreen && !backdrop ? picture : undefined}
        />
      ) : isPlaying ? (
        <StagePlaying
          state={state}
          width={width}
          rows={stageRows}
          favorite={isFavorite?.() ?? false}
          art={onScreen && !backdrop ? picture : undefined}
          trouble={playbackTroubleActive ? (loadingIssue ?? "The stream stopped") : null}
          canSkip={
            Boolean(onSkipSegment) &&
            (state.playerCapabilities ?? MANAGED_MPV_CAPABILITIES).autoSkip
          }
          diagnostics={diagnostics}
          remote={remote}
          onShare={canShare ? () => state.onCommandAction?.("share") : undefined}
        />
      ) : recoveryView?.state.kind === "error" ? (
        <StageBroken
          state={state}
          headline={recoveryView.state.title}
          canRetry={canRetry}
          width={width}
          rows={stageRows}
        >
          <CompanionCueHost cue={companionMoment} rows={6} marginTop={1} />
        </StageBroken>
      ) : (
        <StageFinding
          state={state}
          width={width}
          rows={stageRows}
          elapsed={elapsed}
          moving={waitingForPlayback && timerPolicy.animate && !timerPolicy.freezeWhenOffscreen}
          notice={notice}
        >
          {diagnostics.map((fact) => (
            <StageFact key={fact.label} {...fact} width={width} />
          ))}
          <CompanionCueHost cue={companionMoment} rows={6} marginTop={1} />
        </StageFinding>
      )}
    </ShellFrame>
  );
});
