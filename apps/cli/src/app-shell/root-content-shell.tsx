import type { Container } from "@/container";
import { stremioAddonsEnabled } from "@/domain/provider/stremio-addons";
import type { OfflineMode } from "@/domain/session/offline-mode";
import type { SessionState } from "@/domain/session/SessionState";
import type { SessionStateManager } from "@/domain/session/SessionStateManager";
import { Box } from "ink";
import React from "react";

import { buildDependencyRows } from "./dependency-rows";
import { extractErrorDebugExcerpt } from "./error-debug-excerpt";
import { isListOverlay } from "./lists/list-overlay-state";
import { ListOverlayLoader } from "./lists/ListOverlayLoader";
import { OfflineModeProvider } from "./offline-mode-context";
import { buildFailureView, failureDetailLines } from "./playback-failure-view";
import { buildPlaybackFailureWaterfall } from "./playback-failure-waterfall";
import { PlaybackRootContent, type PlaybackRootContentInput } from "./playback-mount-shell";
import { clearPlaybackShellError, peekPlaybackShellError } from "./playback-shell-error-capture";
import { openSessionProviderPicker } from "./provider-picker-overlay";
import type { ResolvedRootContent, RootContentSession } from "./root-content-state";
import { getRootOverlayResetKey } from "./root-overlay-model";
import type { RootOwnedOverlay } from "./root-shell-state";
import { ErrorShell, RootIdleShell } from "./root-status-shells";
import { runRootWorkflowSafely } from "./root-workflow-dispatch";
import { RootContentSuspension } from "./RootContentSuspension";
import { RootOverlayLoader } from "./RootOverlayLoader";

export type RootContentRendererContext = {
  readonly container: Container;
  readonly state: SessionState;
  readonly stateManager: SessionStateManager;
  readonly rootOverlay: RootOwnedOverlay | null;
  readonly playbackRootInput: PlaybackRootContentInput;
  readonly offlineMode: OfflineMode;
};

/**
 * Renders a mounted browse/post-playback session in a stable first-child
 * position whether or not a root-owned overlay currently covers it. The
 * `Box` identity (keyed by session id) and the `RootContentSuspension`
 * wrapper are present in both states — only `display` and the suspended
 * flag change — so React never unmounts the session's local state (typed
 * query, selection, focus zone, …) while an overlay is
 * open on top of it.
 */
export function RetainedRootContentLayer({
  session,
  suspended,
}: {
  readonly session: RootContentSession;
  readonly suspended: boolean;
}): React.ReactElement {
  return (
    <Box key={session.id} flexGrow={1} display={suspended ? "none" : "flex"}>
      <RootContentSuspension suspended={suspended}>{session.element}</RootContentSuspension>
    </Box>
  );
}

export function renderRootOverlayContent(
  overlay: RootOwnedOverlay,
  ctx: Pick<RootContentRendererContext, "container" | "state">,
): React.ReactElement {
  if (isListOverlay(overlay)) {
    return (
      <ListOverlayLoader
        key={getRootOverlayResetKey(overlay)}
        overlay={overlay}
        state={ctx.state}
        container={ctx.container}
      />
    );
  }
  return (
    <RootOverlayLoader
      key={getRootOverlayResetKey(overlay)}
      overlay={overlay}
      state={ctx.state}
      container={ctx.container}
    />
  );
}

function isMissingTool(cause: string | undefined): boolean {
  return cause !== undefined && cause.endsWith("-missing");
}

export function renderErrorRootContent(
  ctx: Pick<RootContentRendererContext, "container" | "state" | "stateManager">,
): React.ReactElement {
  const { state, container, stateManager } = ctx;
  // The same row model setup and the startup strip read, so the command a
  // failure names is the one this machine was already told about.
  const snapshot = container.capabilitySnapshot;
  const rows = snapshot ? buildDependencyRows(snapshot) : [];
  const fixFor = (id: string) => rows.find((row) => row.id === id)?.fix ?? null;
  const problem = state.playbackProblem;
  const canOpenTracks = Boolean(state.stream) && !isMissingTool(problem?.cause);
  const canAddSource = problem?.cause === "no-stream" && state.mode === "series";
  const canReportFailure = !isMissingTool(problem?.cause);
  const message = state.playbackError || problem?.userMessage;
  const statusNote =
    state.playbackNote && !state.playbackNote.includes("/report-issue") ? state.playbackNote : null;

  return (
    <ErrorShell
      title={state.currentTitle?.name}
      artworkUrl={state.currentTitle?.posterUrl}
      statusNote={statusNote}
      view={buildFailureView({
        problem,
        message,
        source: container.providerRegistry.get(state.provider)?.metadata.name,
        asked: state.askedSources.map(({ name }) => name),
        can: {
          retry: true,
          source: Boolean(state.currentTitle),
          "add-source": canAddSource,
          tracks: canOpenTracks,
          "report-issue": canReportFailure,
          "export-diagnostics": canReportFailure,
        },
        commands: {
          player: fixFor(problem?.cause === "vlc-missing" ? "vlc" : "mpv"),
          ytDlp: fixFor("yt-dlp"),
          curlImpersonate: fixFor("curl-impersonate"),
        },
        curlImpersonates: snapshot?.curl.impersonates,
      })}
      details={failureDetailLines({
        message,
        waterfall: buildPlaybackFailureWaterfall({
          state,
          recentEvents: container.diagnosticsService.getRecent(40),
        }),
        debugExcerpt: container.debugTracePath
          ? extractErrorDebugExcerpt(peekPlaybackShellError())
          : null,
      })}
      onAddSource={
        canAddSource
          ? () => {
              stateManager.dispatch({
                type: "OPEN_OVERLAY",
                overlay: {
                  type: "settings",
                  initialSectionId: stremioAddonsEnabled(container.config.getRaw())
                    ? "stremioAddonAdd"
                    : "experimentalStremioAddons",
                },
              });
            }
          : undefined
      }
      onOpenTracks={
        canOpenTracks
          ? () => {
              stateManager.dispatch({
                type: "SET_PLAYBACK_RECOVERY_REQUEST",
                request: "tracks",
              });
            }
          : undefined
      }
      onReportIssue={
        canReportFailure
          ? () => {
              void runRootWorkflowSafely({ container, action: "report-issue" });
            }
          : undefined
      }
      onExportDiagnostics={
        canReportFailure
          ? () => {
              void runRootWorkflowSafely({ container, action: "export-diagnostics" });
            }
          : undefined
      }
      onResolve={() => {
        clearPlaybackShellError();
        stateManager.dispatch({ type: "CLEAR_PLAYBACK_PROBLEM" });
        stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "idle" });
      }}
      onProviders={
        state.currentTitle
          ? () => {
              void openSessionProviderPicker(container).catch((error: unknown) => {
                container.diagnosticsService.record({
                  category: "ui",
                  message: "Provider recovery picker failed",
                  context: { error: error instanceof Error ? error.message : String(error) },
                });
              });
            }
          : undefined
      }
      onRetry={() => {
        clearPlaybackShellError();
        stateManager.dispatch({ type: "CLEAR_PLAYBACK_PROBLEM" });
        stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "loading" });
      }}
    />
  );
}

export function renderIdleRootContent(
  state: SessionState,
  sourceName?: string,
): React.ReactElement {
  return <RootIdleShell state={state} sourceName={sourceName} />;
}

export function renderPlaybackRootContent(input: PlaybackRootContentInput): React.ReactElement {
  return <PlaybackRootContent {...input} />;
}

export function RootContentBody({
  resolved,
  ctx,
}: {
  readonly resolved: ResolvedRootContent;
  readonly ctx: RootContentRendererContext;
}): React.ReactElement | null {
  return (
    <OfflineModeProvider value={ctx.offlineMode}>
      {renderRootContentBody(resolved, ctx)}
    </OfflineModeProvider>
  );
}

function renderRootContentBody(
  resolved: ResolvedRootContent,
  ctx: RootContentRendererContext,
): React.ReactElement | null {
  switch (resolved.kind) {
    case "error":
      return renderErrorRootContent(ctx);
    case "playback":
      return renderPlaybackRootContent(ctx.playbackRootInput);
    case "mounted":
      return <RetainedRootContentLayer session={resolved.session} suspended={false} />;
    case "overlay-over-mounted":
      return (
        <>
          <RetainedRootContentLayer session={resolved.session} suspended />
          {ctx.rootOverlay ? renderRootOverlayContent(ctx.rootOverlay, ctx) : null}
        </>
      );
    case "overlay":
      return ctx.rootOverlay
        ? renderRootOverlayContent(ctx.rootOverlay, ctx)
        : renderIdleRootContent(ctx.state, ctx.playbackRootInput.activeProvider?.metadata.name);
    case "idle":
    default:
      return renderIdleRootContent(ctx.state, ctx.playbackRootInput.activeProvider?.metadata.name);
  }
}
