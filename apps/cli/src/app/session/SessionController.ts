// =============================================================================
// Session Controller
//
// Orchestrates the application lifecycle through phases.
// Outer loop: Search → Playback → (repeat or quit)
// =============================================================================

import { nameFromHistory } from "@/app/bootstrap/resolve-placeholder-title";
import { primeShareBootstrapStartSeconds } from "@/app/bootstrap/share-bootstrap-start";
import { alignSessionLane } from "@/app/playback/launch-lane";
import { playlistAdvanceEpisode } from "@/app/playback/playback-outcome";
import type { SearchPhaseInput } from "@/app/search/SearchPhase";
import {
  createPendingBootstrap,
  spendBootstrapIntent,
  type RequestedEpisode,
} from "@/app/session/pending-bootstrap";
import type { Phase, PhaseResult, PhaseContext } from "@/app/session/Phase";
import { presentSessionFailure } from "@/app/session/present-session-failure";
import { abortOrphanDownloadResolve, type Container } from "@/container";
import type { SessionStateManager } from "@/domain/session/SessionStateManager";
import type { EpisodeInfo, TitleInfo } from "@/domain/types";
import { runBackgroundTask } from "@/services/diagnostics/background-task";
import { buildDiagnosticEvent } from "@/services/diagnostics/diagnostic-event-helpers";

export type SessionOutcome = "quit" | "mode_switch";

export interface SessionBootstrap {
  /** A machine check must leave the update notice for a regular launch. */
  launchedWithSetup?: boolean;
  initialQuery?: string;
  initialTitle?: TitleInfo | null;
  initialEpisode?: EpisodeInfo | null;
  /** Raw `-e/--episode [--season]` pick, shaped into an EpisodeInfo once the title is known. */
  requestedEpisode?: RequestedEpisode;
  initialRoute?: SearchPhaseInput["initialRoute"];
  preserveExistingSearch?: boolean;
  /** 1-based search result index for the first bootstrap query (`--jump` / `--quick`). */
  autoPickSearchResultIndex?: number;
}

/**
 * Arm the one-shot `-e/--episode` request for the picked title. The raw
 * numbers go into `state.episodeRequest`; PlaybackPhase folds them into the
 * `flags`/`preselectedEpisode` its episode-entry resolver already supports
 * (anime season-1 flattening included), so a flag pick plays directly instead
 * of opening the starting menu.
 */
function armEpisodeRequest(
  stateManager: SessionStateManager,
  request: RequestedEpisode | undefined,
): void {
  if (!request) return;
  stateManager.dispatch({
    type: "SET_EPISODE_REQUEST",
    episode: { season: request.season, episode: request.episode },
  });
}

export class SessionController {
  private abortController = new AbortController();
  private shutdownStarted = false;

  constructor(private container: Container) {}

  /**
   * Synchronous quiescence only: stop new session/player/download work without
   * touching external resources, so the shutdown coordinator can restore the
   * terminal and preserve state before mpv/Discord teardown. Idempotent.
   */
  public beginShutdown(): void {
    if (this.shutdownStarted) return;
    this.shutdownStarted = true;
    this.container.player.beginShutdown();
    this.container.workControl.cancelActive("shutdown");
    abortOrphanDownloadResolve(this.container);
    this.abortController.abort("shutdown");
  }

  /** Bounded external cleanup (mpv session, Discord presence), failure-isolated. */
  public async releaseExternalResources(): Promise<void> {
    const cleanupResults = await Promise.allSettled([
      this.container.player.releasePersistentSession(),
      this.container.presence.shutdown(),
    ]);
    for (const result of cleanupResults) {
      if (result.status === "fulfilled") continue;
      this.container.diagnosticsService.record(
        buildDiagnosticEvent({
          category: "session",
          operation: "session.shutdown.cleanup.failed",
          status: "failed",
          severity: "recoverable",
          failureClass: "unknown",
          message: "Session shutdown cleanup failed",
          context: { error: String(result.reason) },
        }),
      );
    }
  }

  /** Compatibility wrapper until every caller uses the split lifecycle. */
  public async shutdown(): Promise<void> {
    this.beginShutdown();
    await this.releaseExternalResources();
  }

  async run(bootstrap: SessionBootstrap = {}): Promise<void> {
    const { logger, tracer, stateManager, diagnosticsService } = this.container;
    // One object, spent in one call. These were six independent locals cleared
    // per-branch, and the direct-title branch cleared only two of them — see
    // `spendBootstrapIntent`.
    const pending = createPendingBootstrap(bootstrap);

    await tracer.span("session", async () => {
      try {
        diagnosticsService.record(
          buildDiagnosticEvent({
            category: "session",
            operation: "session.started",
            status: "started",
            severity: "healthy",
            recommendedAction: "none",
            message: "Session started",
            correlation: { sessionId: this.container.sessionId },
            context: {
              mode: stateManager.getState().mode,
              provider: stateManager.getState().provider,
            },
          }),
        );
        while (true) {
          // Liveness floor: phases are trusted to block on real input, and the
          // `continue` paths below assume it. A phase that returns
          // `cancelled`/`error` without ever yielding would retry on pure
          // microtasks and starve the event loop entirely — timers dead, signal
          // handlers undelivered (see the offlineMode+empty-query fix in
          // SearchPhase). One macrotask yield per iteration keeps any such
          // retry a quittable busy loop instead of a hard deadlock.
          await Bun.sleep(0);
          let title: TitleInfo;
          if (pending.initialTitle) {
            title = nameFromHistory(pending.initialTitle, this.container.historyRepository);
            stateManager.dispatch({ type: "SELECT_TITLE", title });
            if (pending.initialEpisode) {
              stateManager.dispatch({ type: "SELECT_EPISODE", episode: pending.initialEpisode });
            }
            // An explicit `-e/--episode` outranks even a resolved resume target
            // (`--continue -e 5` plays E5, not the newest unfinished entry) —
            // PlaybackPhase prefers the armed request over `currentEpisode`.
            armEpisodeRequest(stateManager, pending.requestedEpisode);
            spendBootstrapIntent(pending);
          } else {
            // Phase 1: Search
            const requestedEpisode = pending.requestedEpisode;
            const searchResult = await this.executePhase(
              {
                launchedWithSetup: bootstrap.launchedWithSetup,
                initialQuery: pending.initialQuery,
                initialRoute: pending.initialRoute,
                preserveExistingSearch: pending.preserveExistingSearch,
                autoPickSearchResultIndex: pending.autoPickSearchResultIndex,
              } satisfies SearchPhaseInput,
              new (await import("@/app/search/SearchPhase")).SearchPhase(),
            );
            spendBootstrapIntent(pending);

            if (this.abortController.signal.aborted) break;

            if (searchResult.status === "quit") break;
            if (searchResult.status === "cancelled") continue;
            if (searchResult.status === "error") {
              logger.error("Search phase failed", { error: searchResult.error });
              continue;
            }

            title = searchResult.value;
            // `-e/--episode` survives the pick: the raw request becomes the
            // episode-entry flags PlaybackPhase reads at launch.
            armEpisodeRequest(stateManager, requestedEpisode);
          }

          // Phase 2: Playback (inner loop for episodes)
          const playbackResult = await this.executePhase(
            title,
            new (await import("@/app/playback/PlaybackPhase")).PlaybackPhase(),
          );

          runBackgroundTask({
            task: "presence.clearAfterPlayback",
            category: "presence",
            diagnostics: diagnosticsService,
            context: { sessionId: this.container.sessionId, reason: "playback-exited" },
            run: () => this.container.presence.clearPlayback("playback-exited"),
          });

          if (this.abortController.signal.aborted) break;

          if (playbackResult.status === "quit") break;
          if (playbackResult.status === "cancelled") continue;
          if (playbackResult.status === "error") {
            logger.error("Playback phase failed", { error: playbackResult.error });
            diagnosticsService.record(
              buildDiagnosticEvent({
                category: "playback",
                operation: "playback.phase.failed",
                status: "failed",
                severity: playbackResult.error.retryable ? "recoverable" : "blocked",
                recommendedAction: playbackResult.error.retryable
                  ? "fallback-provider"
                  : "export-diagnostics",
                spanFamily: "playback.startup",
                message: "Playback phase failed",
                context: {
                  code: playbackResult.error.code,
                  retryable: playbackResult.error.retryable,
                  message: playbackResult.error.message,
                },
              }),
            );
            const failedEpisode = stateManager.getState().currentEpisode;
            const decision = await presentSessionFailure(
              this.container,
              this.abortController.signal,
              playbackResult.error,
            );
            if (this.abortController.signal.aborted) break;
            if (decision === "retry") {
              pending.initialTitle = title;
              pending.initialEpisode = failedEpisode;
            } else {
              pending.preserveExistingSearch = true;
            }
            stateManager.dispatch({ type: "RESET_CONTENT" });
            continue;
          }

          // Playback completed (mode switch or back to search)
          const outcome = playbackResult.value;
          if (outcome === "quit") break;
          if (typeof outcome === "object" && outcome.type === "history_entry") {
            pending.initialTitle = outcome.title;
            pending.initialEpisode = outcome.episode ?? null;
            primeShareBootstrapStartSeconds(outcome.startSeconds);
            pending.preserveExistingSearch = false;
            stateManager.dispatch({ type: "RESET_CONTENT" });
            continue;
          }
          if (typeof outcome === "object" && outcome.type === "browse_route") {
            pending.initialRoute = outcome.route;
            pending.preserveExistingSearch = false;
            stateManager.dispatch({ type: "RESET_CONTENT" });
            continue;
          }
          if (typeof outcome === "object" && outcome.type === "playlist-advance") {
            pending.initialTitle = outcome.titleInfo;
            // Carried like history_entry's episode: a SELECT_EPISODE here was
            // cleared by RESET_CONTENT and SELECT_TITLE before playback read it,
            // so an explicit Up Next S02E07 opened the starting picker.
            pending.initialEpisode = playlistAdvanceEpisode(outcome);
            alignSessionLane(this.container, { mode: outcome.mode, title: outcome.titleInfo });
            pending.preserveExistingSearch = false;
            stateManager.dispatch({ type: "RESET_CONTENT" });
            continue;
          }
          if (outcome === "back_to_results") {
            stateManager.dispatch({ type: "RESET_CONTENT" });
            pending.preserveExistingSearch = true;
          }
          if (outcome === "back_to_history") {
            pending.initialRoute = "history";
            stateManager.dispatch({ type: "RESET_CONTENT" });
            pending.preserveExistingSearch = false;
          }
          if (outcome === "back_to_search") {
            // Returning to a fresh search must drop the finished session's
            // context: clear currentTitle (so the /download context command is
            // gone) and reset the autoplay/autoskip pause flags (so the
            // "autoplay paused" banner does not bleed into the new search).
            stateManager.dispatch({ type: "RESET_CONTENT" });
            pending.preserveExistingSearch = false;
          }
          // "mode_switch" falls through to next iteration
        }
      } catch (e) {
        logger.error("Session fatal error", { error: String(e) });
        diagnosticsService.record(
          buildDiagnosticEvent({
            category: "session",
            operation: "session.fatal",
            status: "failed",
            severity: "blocked",
            failureClass: "unknown",
            message: "Session fatal error",
            context: { error: String(e) },
          }),
        );
        throw e;
      }
    });
  }

  private async executePhase<TInput, TOutput>(
    input: TInput,
    phase: Phase<TInput, TOutput>,
  ): Promise<PhaseResult<TOutput>> {
    const { tracer } = this.container;

    return tracer.span(phase.name, async () => {
      const context: PhaseContext = {
        container: this.container,
        signal: this.abortController.signal,
      };
      return phase.execute(input, context);
    });
  }
}
