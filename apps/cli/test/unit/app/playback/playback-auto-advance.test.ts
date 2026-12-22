import { afterEach, describe, expect, spyOn, test } from "bun:test";

import {
  advanceToNextEpisode,
  openPostPlayAndRunUpNext,
} from "@/app/playback/playback-auto-advance";
import type { EpisodeAttempt } from "@/app/playback/playback-episode-attempt";
import type { EpisodeContext } from "@/app/playback/playback-episode-context";
import type { NextEpisodePrefetch } from "@/app/playback/playback-next-episode-prefetch";
import { NEXT_ITERATION, type PlaybackLoopState } from "@/app/playback/playback-phase-session";
import { createPlaybackSessionState } from "@/app/playback/playback-session-controller";
import { startFromBeginning } from "@/app/playback/playback-start-intent";
import type { ReadyEpisodeStream } from "@/app/playback/playback-stream-ready";
import { planMediaQueuePlacement } from "@/domain/queue/QueuePlanner";
import { createInitialState, reduceState } from "@/domain/session/SessionState";
import type { PlaybackResult } from "@/domain/types";
import type { QueueEntry } from "@kunai/storage";

let sleepSpy: ReturnType<typeof spyOn<typeof Bun, "sleep">> | null = null;

afterEach(() => {
  sleepSpy?.mockRestore();
  sleepSpy = null;
});

function eofResult(): PlaybackResult {
  return {
    endReason: "eof",
    watchedSeconds: 1_400,
    duration: 1_400,
    lastNonZeroPositionSeconds: 1_400,
    lastNonZeroDurationSeconds: 1_400,
    playerExitCode: 0,
    playerExitSignal: null,
  };
}

function makeQueueEntry(priority: number): QueueEntry {
  return {
    id: "q-1",
    title: "Next Show",
    titleId: "tmdb:99",
    mediaKind: "series",
    season: 1,
    episode: 2,
    priority,
  } as QueueEntry;
}

function createHarness(options: {
  queueHead?: QueueEntry | null;
  autoplaySessionPaused?: boolean;
  stopAfterCurrent?: boolean;
  countdownResult?: "continue" | "cancelled";
}) {
  let state = {
    ...createInitialState("vidlink", "anilight", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "en" },
      movie: { audio: "original", subtitle: "en" },
    }),
    autoplaySessionPaused: options.autoplaySessionPaused ?? false,
  };

  let peekCount = 0;
  let releasedSession = false;
  let suspendedReason: string | null = null;
  const handedOff: unknown[] = [];
  const navigated: unknown[] = [];
  const rollbacks: unknown[] = [];
  const dispatched: unknown[] = [];
  const diagnostics: string[] = [];

  const container = {
    stateManager: {
      getState: () => state,
      dispatch: (action: Parameters<typeof reduceState>[1]) => {
        dispatched.push(action);
        state = reduceState(state, action);
      },
      subscribe: () => () => {},
      initialize: () => {},
    },
    logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    config: {
      quitNearEndBehavior: "auto-next",
      quitNearEndThresholdMode: "credits-or-90-percent",
      autoplayRecommendations: false,
    },
    diagnosticsService: {
      record: (entry: { message: string }) => {
        diagnostics.push(entry.message);
      },
    },
    queueService: {
      peekNext: () => {
        peekCount += 1;
        return options.queueHead ?? undefined;
      },
      beginPlayback: (id: string) => ({
        queueId: id,
        startedAt: "2026-01-01T00:00:00.000Z",
      }),
      rollbackBeforeStart: (intent: unknown, failure: unknown) => {
        rollbacks.push({ intent, failure });
      },
    },
    player: {
      releasePersistentSession: async () => {
        releasedSession = true;
      },
    },
    playerControl: {
      consumeLastAction: () => null,
      consumePendingStreamSelection: () => null,
      consumePendingEpisodeSelection: () => null,
      consumePendingTitleSelection: () => null,
    },
    presenceService: {
      clearPlayback: async () => {},
    },
    recommendationService: {
      getRecommendations: async () => [],
    },
    catalogScheduleService: undefined,
  };

  const abortController = new AbortController();
  const loop = {
    context: {
      container,
      signal: abortController.signal,
    },
    host: {
      runAutoNextCountdown: async () => {
        if (options.countdownResult === "cancelled") {
          container.stateManager.dispatch({
            type: "SET_SESSION_AUTOPLAY_PAUSED",
            paused: true,
          });
        }
        return options.countdownResult ?? "continue";
      },
      updateFeedback: () => {},
    },
    title: { id: "tmdb:1", name: "Current Show", type: "series" },
    run: {
      playbackSession: {
        ...createPlaybackSessionState({ autoNextEnabled: true }),
        stopAfterCurrent: options.stopAfterCurrent ?? false,
      },
      pendingStart: null,
    },
    episodePrefetch: {
      hasReadyFor: () => false,
      suspend: (reason: string) => {
        suspendedReason = reason;
      },
    },
    navigatePlaybackEpisode: async (episode: unknown, opts: unknown) => {
      navigated.push({ episode, opts });
      return startFromBeginning();
    },
  } as unknown as PlaybackLoopState;

  const attempt = {
    currentEpisode: { season: 1, episode: 1 },
    resolvedProviderId: "vidlink",
    playbackIterationAbort: new AbortController(),
  } as unknown as EpisodeAttempt;

  const episodeContext = {
    episodeAvailability: {
      nextEpisode: { season: 1, episode: 2 },
      previousEpisode: null,
      nextSeasonEpisode: null,
      upcomingNext: null,
      animeNextReleaseUnknown: false,
      tmdbUnavailable: false,
    },
    buildPrefetchTarget: (episode: { season: number; episode: number }, providerId: string) => ({
      episode,
      providerId,
    }),
  } as unknown as EpisodeContext;

  const ready = {
    effectiveTiming: { current: null },
  } as unknown as ReadyEpisodeStream;

  const prefetch = {
    handoffNextEpisodePrefetch: async (target: unknown) => {
      handedOff.push(target);
    },
    prefetchedRecommendationItems: null,
  } as unknown as NextEpisodePrefetch;

  return {
    loop,
    attempt,
    episodeContext,
    ready,
    prefetch,
    get state() {
      return state;
    },
    get peekCount() {
      return peekCount;
    },
    get releasedSession() {
      return releasedSession;
    },
    get suspendedReason() {
      return suspendedReason;
    },
    navigated,
    handedOff,
    rollbacks,
    dispatched,
    diagnostics,
  };
}

describe("advanceToNextEpisode", () => {
  test("advances to the next episode and hands off prefetch when countdown completes", async () => {
    const h = createHarness({ countdownResult: "continue" });

    const outcome = await advanceToNextEpisode(
      h.loop,
      h.attempt,
      h.episodeContext,
      h.ready,
      h.prefetch,
      eofResult(),
    );

    expect(outcome.kind).toBe("exit");
    expect(h.navigated).toEqual([
      {
        episode: { season: 1, episode: 2 },
        opts: { loadingOrder: "before-start", resetStopAfterCurrent: true },
      },
    ]);
    expect(h.handedOff).toHaveLength(1);
    expect(h.diagnostics).toContain("Auto-next advancing to next episode");
  });

  test("proceeds and syncs autoplayPaused when the countdown is cancelled", async () => {
    const h = createHarness({ countdownResult: "cancelled" });

    const outcome = await advanceToNextEpisode(
      h.loop,
      h.attempt,
      h.episodeContext,
      h.ready,
      h.prefetch,
      eofResult(),
    );

    expect(outcome.kind).toBe("proceed");
    expect(h.loop.run.playbackSession.autoplayPaused).toBe(true);
    expect(h.loop.run.playbackSession.autoplayPauseReason).toBe("user");
    expect(h.navigated).toHaveLength(0);
    expect(h.diagnostics).toContain("Auto-next countdown cancelled");
  });

  test("blocks catalog auto-next and preserves the single queue head snapshot when play-next is queued", async () => {
    const queueHead = makeQueueEntry(planMediaQueuePlacement("next").priority);
    const h = createHarness({ queueHead });

    const outcome = await advanceToNextEpisode(
      h.loop,
      h.attempt,
      h.episodeContext,
      h.ready,
      h.prefetch,
      eofResult(),
    );

    expect(outcome.kind).toBe("proceed");
    if (outcome.kind !== "proceed") return;
    expect(h.peekCount).toBe(1);
    expect(outcome.autoAdvanceQueueHead).toBe(queueHead);
    expect(h.navigated).toHaveLength(0);
  });
});

describe("openPostPlayAndRunUpNext", () => {
  test("consumes stopAfterCurrent, releases mpv, and suspends prefetch", async () => {
    const h = createHarness({ stopAfterCurrent: true });
    const plan = {
      nextEpisode: null,
      catalogAutoplayEndBanner: undefined,
      autoAdvanceQueueHead: undefined,
      readAutoAdvanceGuards: () => ({
        endReason: "eof" as const,
        autoplayPaused: false,
        autoplaySessionPaused: false,
        signalAborted: false,
      }),
    };

    const outcome = await openPostPlayAndRunUpNext(
      h.loop,
      h.attempt,
      h.episodeContext,
      h.prefetch,
      eofResult(),
      plan,
    );

    expect(outcome.kind).toBe("proceed");
    if (outcome.kind !== "proceed") return;
    expect(outcome.stopAfterCurrentAtMenuEntry).toBe(true);
    expect(h.loop.run.playbackSession.stopAfterCurrent).toBe(false);
    expect(h.releasedSession).toBe(true);
    expect(h.suspendedReason).toBe("post-playback-menu");
    expect(h.attempt.playbackIterationAbort.signal.aborted).toBe(true);
  });

  test("advances into the queued play-next entry once the countdown finishes", async () => {
    sleepSpy = spyOn(Bun, "sleep").mockImplementation(() => Promise.resolve());
    const queueHead = makeQueueEntry(planMediaQueuePlacement("next").priority);
    const h = createHarness({ queueHead });
    const plan = {
      nextEpisode: { season: 1, episode: 2 },
      catalogAutoplayEndBanner: undefined,
      autoAdvanceQueueHead: queueHead,
      readAutoAdvanceGuards: () => ({
        endReason: "eof" as const,
        autoplayPaused: false,
        autoplaySessionPaused: false,
        signalAborted: false,
      }),
    };

    const outcome = await openPostPlayAndRunUpNext(
      h.loop,
      h.attempt,
      h.episodeContext,
      h.prefetch,
      eofResult(),
      plan,
    );

    expect(outcome.kind).toBe("exit");
    if (outcome.kind !== "exit") return;
    expect(outcome.step).not.toBe(NEXT_ITERATION);
    if (outcome.step === NEXT_ITERATION) return;
    expect(outcome.step.status).toBe("success");
    expect(h.rollbacks).toHaveLength(0);
    expect(sleepSpy).toHaveBeenCalled();
  });

  test("rolls back queue intent when autoplay is paused during the Up Next countdown", async () => {
    const queueHead = makeQueueEntry(planMediaQueuePlacement("next").priority);
    const h = createHarness({ queueHead });
    sleepSpy = spyOn(Bun, "sleep").mockImplementation(() => {
      h.loop.context.container.stateManager.dispatch({
        type: "SET_SESSION_AUTOPLAY_PAUSED",
        paused: true,
      });
      return Promise.resolve();
    });
    const plan = {
      nextEpisode: { season: 1, episode: 2 },
      catalogAutoplayEndBanner: undefined,
      autoAdvanceQueueHead: queueHead,
      readAutoAdvanceGuards: () => ({
        endReason: "eof" as const,
        autoplayPaused: false,
        autoplaySessionPaused: false,
        signalAborted: false,
      }),
    };

    const outcome = await openPostPlayAndRunUpNext(
      h.loop,
      h.attempt,
      h.episodeContext,
      h.prefetch,
      eofResult(),
      plan,
    );

    expect(outcome.kind).toBe("proceed");
    expect(h.rollbacks).toHaveLength(1);
    expect(h.loop.run.playbackSession.autoplayPaused).toBe(true);
  });
});
