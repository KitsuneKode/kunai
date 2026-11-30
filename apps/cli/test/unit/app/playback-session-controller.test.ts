import { describe, expect, test } from "bun:test";

import {
  createPlaybackSessionState,
  explainAutoplayBlockReason,
  explainAutoplayNoNextEpisodeCatalogHint,
  resolveAutoplayAdvanceEpisode,
  transitionPlaybackSessionPhase,
  didPlaybackFailToStart,
  didPlaybackStart,
  resolvePlaybackResultDecision,
  resolvePostPlaybackSessionAction,
  syncPlaybackSessionState,
} from "@/app/playback/playback-session-controller";
import type { EpisodeAvailability } from "@/domain/playback/playback-policy";
import type { PlaybackResult, PlaybackTimingMetadata, TitleInfo } from "@/domain/types";

const seriesTitle: TitleInfo = {
  id: "1396",
  type: "series",
  name: "Breaking Bad",
};

const nextSeasonAvailability: EpisodeAvailability = {
  previousEpisode: { season: 2, episode: 4 },
  nextEpisode: { season: 3, episode: 1 },
  nextSeasonEpisode: { season: 3, episode: 1 },
  upcomingNext: null,
  animeNextReleaseUnknown: false,
  tmdbUnavailable: false,
};

const baseResult: PlaybackResult = {
  watchedSeconds: 1200,
  duration: 1210,
  endReason: "eof",
};

const midEpisodeQuit: PlaybackResult = {
  watchedSeconds: 500,
  duration: 1210,
  endReason: "quit",
};

const creditsTiming: PlaybackTimingMetadata = {
  tmdbId: "1396",
  type: "series",
  intro: [],
  recap: [],
  credits: [{ startMs: 1_200_000, endMs: null }],
  preview: [],
};

describe("playback session lifecycle", () => {
  test("starts in selection and moves through resolving playing ending and post-playback", () => {
    let session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(session.phase).toBe("selecting");

    session = transitionPlaybackSessionPhase(session, "episode-selected");
    expect(session.phase).toBe("resolving");

    session = transitionPlaybackSessionPhase(session, "stream-ready");
    expect(session.phase).toBe("ready");

    session = transitionPlaybackSessionPhase(session, "playback-started");
    expect(session.phase).toBe("playing");

    session = transitionPlaybackSessionPhase(session, "playback-ended");
    expect(session.phase).toBe("ending");

    session = transitionPlaybackSessionPhase(session, "post-playback-opened");
    expect(session.phase).toBe("post-playback");
  });

  test("keeps recovery and failure as explicit phases instead of hidden flags", () => {
    let session = transitionPlaybackSessionPhase(
      createPlaybackSessionState({ autoNextEnabled: true }),
      "episode-selected",
    );

    session = transitionPlaybackSessionPhase(session, "recovery-started");
    expect(session.phase).toBe("recovering");

    session = transitionPlaybackSessionPhase(session, "failure-shown");
    expect(session.phase).toBe("failed");

    session = transitionPlaybackSessionPhase(session, "resume-requested");
    expect(session.phase).toBe("resolving");
  });
});

describe("resolvePlaybackResultDecision", () => {
  test("pauses autoplay for a detached handoff without inferring playback outcomes", () => {
    const decision = resolvePlaybackResultDecision({
      result: {
        watchedSeconds: 0,
        duration: 0,
        endReason: "unknown",
        resultSource: "handoff",
        handoff: { accepted: true, player: "vlc", launcher: "termux-am" },
      },
      controlAction: null,
      session: createPlaybackSessionState({ autoNextEnabled: true }),
    });

    expect(decision).toMatchObject({
      session: { autoplayPauseReason: "detached", autoplayPaused: true },
      shouldRefreshSource: false,
      shouldFallbackProvider: false,
      shouldTreatAsInterrupted: false,
    });
  });

  test("marks manual stop as interrupted autoplay pause unless the user already paused it", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(
      resolvePlaybackResultDecision({
        result: midEpisodeQuit,
        controlAction: "stop",
        session,
      }),
    ).toMatchObject({
      session: {
        mode: "autoplay-chain",
        autoplayPauseReason: "interrupted",
        autoplayPaused: true,
        stopAfterCurrent: false,
      },
      shouldRefreshSource: false,
      shouldFallbackProvider: false,
      shouldTreatAsInterrupted: true,
    });

    expect(
      resolvePlaybackResultDecision({
        result: midEpisodeQuit,
        controlAction: "stop",
        session: {
          ...session,
          autoplayPauseReason: "user",
          autoplayPaused: true,
        },
      }).session.autoplayPauseReason,
    ).toBe("user");
  });

  test("does not auto-refresh on a clean voluntary quit", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(
      resolvePlaybackResultDecision({
        result: {
          watchedSeconds: 0,
          duration: 0,
          endReason: "quit",
          playerExitedCleanly: true,
        },
        controlAction: null,
        session,
      }),
    ).toMatchObject({
      shouldRefreshSource: false,
    });
  });

  test("keeps refresh recover and fallback decisions explicit without forcing interruption", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(
      resolvePlaybackResultDecision({
        result: baseResult,
        controlAction: "refresh",
        session,
      }),
    ).toMatchObject({
      session: {
        autoplayPauseReason: null,
        autoplayPaused: false,
      },
      shouldRefreshSource: true,
      shouldFallbackProvider: false,
      shouldTreatAsInterrupted: false,
    });

    expect(
      resolvePlaybackResultDecision({
        result: baseResult,
        controlAction: "recover",
        session,
      }),
    ).toMatchObject({
      session: {
        autoplayPauseReason: null,
        autoplayPaused: false,
      },
      shouldRefreshSource: true,
      shouldFallbackProvider: false,
      shouldTreatAsInterrupted: false,
    });

    expect(
      resolvePlaybackResultDecision({
        result: baseResult,
        controlAction: "fallback",
        session,
      }),
    ).toMatchObject({
      session: {
        autoplayPauseReason: null,
        autoplayPaused: false,
      },
      shouldRefreshSource: false,
      shouldFallbackProvider: true,
      shouldTreatAsInterrupted: false,
    });
  });

  test("re-resolve actions keep autoplay across a mid-episode quit (provider/source/quality/recover)", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    const reResolveActions = [
      "pick-source",
      "pick-quality",
      "pick-stream",
      "recover",
      "recompute",
      "fallback",
      "refresh",
      "reload-subtitles",
      "select-subtitle",
    ] as const;
    for (const controlAction of reResolveActions) {
      const decision = resolvePlaybackResultDecision({
        result: { ...baseResult, endReason: "quit" },
        controlAction,
        session,
      });
      expect(decision.session.autoplayPauseReason).toBeNull();
      expect(decision.shouldTreatAsInterrupted).toBe(false);
    }
    // A genuine user stop still pauses autoplay as interrupted.
    expect(
      resolvePlaybackResultDecision({
        result: midEpisodeQuit,
        controlAction: "stop",
        session,
      }).session.autoplayPauseReason,
    ).toBe("interrupted");
  });

  test("refreshes source after suspected dead stream eof", () => {
    const decision = resolvePlaybackResultDecision({
      result: {
        watchedSeconds: 120,
        duration: 1800,
        endReason: "unknown",
        suspectedDeadStream: true,
      },
      controlAction: null,
      session: createPlaybackSessionState({ autoNextEnabled: true }),
    });

    expect(decision.shouldRefreshSource).toBe(true);
    expect(decision.shouldFallbackProvider).toBe(false);
  });

  test("didPlaybackStart calls a short watch a start, not a failure", () => {
    // The post-play hero used to answer this with a success threshold —
    // `eof || watchedSeconds >= 30 || resumeSeconds > 10` — so a real but short
    // session was reported as "playback didn't start". That is a claim about the
    // app failing, and it needs evidence rather than the absence of evidence.
    expect(
      didPlaybackStart({
        watchedSeconds: 12,
        duration: 5000,
        endReason: "quit",
        lastTrustedProgressSeconds: 12,
      }),
    ).toBe(true);

    // Stats can go missing (no IPC sample) on a session that genuinely played.
    // Unknown duration is not proof of a failure to start.
    expect(
      didPlaybackStart({
        watchedSeconds: 0,
        duration: 0,
        endReason: "quit",
        playerExitedCleanly: true,
      }),
    ).toBe(true);

    expect(didPlaybackStart({ watchedSeconds: 1400, duration: 1400, endReason: "eof" })).toBe(true);
  });

  test("didPlaybackStart still reports the cases with real evidence of no start", () => {
    // mpv exited non-zero without ever reporting progress.
    expect(
      didPlaybackStart({ watchedSeconds: 0, duration: 0, endReason: "error", playerExitCode: 1 }),
    ).toBe(false);

    // The file loaded — duration is known — and playback never advanced.
    expect(
      didPlaybackStart({
        watchedSeconds: 0,
        duration: 1400,
        endReason: "quit",
        lastTrustedProgressSeconds: 0,
      }),
    ).toBe(false);

    // The crash shape: mpv emitted one positive-but-trivial sample while dying
    // (the compositor kill looked exactly like this), then quit a tenth of a
    // second in. A positive sample is not proof of life — nothing here would
    // even persist, and this session must never reach "movie complete".
    expect(
      didPlaybackStart({
        watchedSeconds: 0.10475,
        duration: 8888,
        endReason: "quit",
        lastTrustedProgressSeconds: 0.063042,
      }),
    ).toBe(false);

    // Near-end quits are completion evidence, not a failed start, even when the
    // film is short enough that ten seconds would clear the progress floor.
    expect(
      didPlaybackStart({
        watchedSeconds: 170,
        duration: 180,
        endReason: "quit",
        lastTrustedProgressSeconds: 170,
      }),
    ).toBe(true);
  });

  test("didPlaybackFailToStart detects load failures without treating user quit as failure", () => {
    expect(
      didPlaybackFailToStart({
        watchedSeconds: 0,
        duration: 0,
        endReason: "error",
      }),
    ).toBe(true);
    expect(
      didPlaybackFailToStart({
        watchedSeconds: 0,
        duration: 0,
        endReason: "unknown",
        playerExitCode: 1,
      }),
    ).toBe(true);
    expect(
      didPlaybackFailToStart({
        watchedSeconds: 0,
        duration: 0,
        endReason: "quit",
      }),
    ).toBe(false);
    expect(
      didPlaybackFailToStart({
        watchedSeconds: 45,
        duration: 1200,
        endReason: "error",
      }),
    ).toBe(false);
  });

  test("refreshes source when playback failed to start before post-play", () => {
    const decision = resolvePlaybackResultDecision({
      result: {
        watchedSeconds: 0,
        duration: 0,
        endReason: "error",
        playerExitCode: 1,
      },
      controlAction: null,
      session: createPlaybackSessionState({ autoNextEnabled: true }),
    });

    expect(decision.shouldRefreshSource).toBe(true);
    expect(decision.shouldTreatAsInterrupted).toBe(false);
  });

  test("does not treat a near-end quit as an interruption by default", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(
      resolvePlaybackResultDecision({
        result: {
          watchedSeconds: 1205,
          duration: 1210,
          endReason: "quit",
        },
        controlAction: "stop",
        session,
      }),
    ).toMatchObject({
      session: {
        autoplayPauseReason: null,
        autoplayPaused: false,
      },
      shouldTreatAsInterrupted: false,
    });
  });

  test("does not treat explicit episode picker navigation as an interruption", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(
      resolvePlaybackResultDecision({
        result: { watchedSeconds: 300, duration: 1200, endReason: "quit" },
        controlAction: "pick-episode",
        session,
      }),
    ).toMatchObject({
      session: {
        autoplayPauseReason: null,
        autoplayPaused: false,
      },
      shouldTreatAsInterrupted: false,
    });
  });

  test("does not treat return-to-search as an interrupted autoplay pause", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(
      resolvePlaybackResultDecision({
        result: { watchedSeconds: 300, duration: 1200, endReason: "quit" },
        controlAction: "back-to-search",
        session,
      }),
    ).toMatchObject({
      session: {
        autoplayPauseReason: null,
        autoplayPaused: false,
      },
      shouldTreatAsInterrupted: false,
    });
  });

  test("treats a quit after credits timing as complete instead of interrupted", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(
      resolvePlaybackResultDecision({
        result: {
          watchedSeconds: 1201,
          duration: 1500,
          endReason: "quit",
        },
        controlAction: "stop",
        session,
        timing: creditsTiming,
      }),
    ).toMatchObject({
      session: {
        autoplayPauseReason: null,
        autoplayPaused: false,
      },
      shouldTreatAsInterrupted: false,
    });
  });
});

describe("resolveAutoplayAdvanceEpisode", () => {
  test("does not auto-advance after a suspected dead stream even near the end", async () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    const next = await resolveAutoplayAdvanceEpisode({
      result: {
        watchedSeconds: 1140,
        duration: 1200,
        endReason: "eof",
        lastNonZeroPositionSeconds: 1140,
        lastNonZeroDurationSeconds: 1200,
        suspectedDeadStream: true,
      },
      title: seriesTitle,
      currentEpisode: { season: 2, episode: 4 },
      session,
      availability: nextSeasonAvailability,
    });

    expect(next).toBeNull();
    expect(
      explainAutoplayBlockReason({
        result: {
          watchedSeconds: 1140,
          duration: 1200,
          endReason: "eof",
          lastNonZeroPositionSeconds: 1140,
          lastNonZeroDurationSeconds: 1200,
          suspectedDeadStream: true,
        },
        title: seriesTitle,
        currentEpisode: { season: 2, episode: 4 },
        session,
        availability: nextSeasonAvailability,
      }),
    ).toBe("not-near-end");
  });
});

describe("resolvePostPlaybackSessionAction", () => {
  test("toggle-autoplay flips between explicit user pause and active autoplay", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(resolvePostPlaybackSessionAction("toggle-autoplay", session)).toEqual({
      session: {
        phase: "selecting",
        mode: "autoplay-chain",
        autoplayPauseReason: "user",
        autoplayPaused: true,
        stopAfterCurrent: false,
      },
    });

    expect(
      resolvePostPlaybackSessionAction("toggle-autoplay", {
        ...session,
        autoplayPauseReason: "user",
        autoplayPaused: true,
      }),
    ).toEqual({
      session: {
        phase: "selecting",
        mode: "autoplay-chain",
        autoplayPauseReason: null,
        autoplayPaused: false,
        stopAfterCurrent: false,
      },
    });
  });

  test("resume and replay only clear interruption pauses", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(
      resolvePostPlaybackSessionAction("resume", {
        ...session,
        autoplayPauseReason: "interrupted",
        autoplayPaused: true,
      }),
    ).toEqual({
      session: {
        phase: "selecting",
        mode: "autoplay-chain",
        autoplayPauseReason: null,
        autoplayPaused: false,
        stopAfterCurrent: false,
      },
    });

    expect(
      resolvePostPlaybackSessionAction("replay", {
        ...session,
        autoplayPauseReason: "user",
        autoplayPaused: true,
      }),
    ).toEqual({
      session: {
        phase: "selecting",
        mode: "autoplay-chain",
        autoplayPauseReason: "user",
        autoplayPaused: true,
        stopAfterCurrent: false,
      },
    });
  });
});

describe("resolveAutoplayAdvanceEpisode", () => {
  test("advances across seasons when autoplay is active and playback finished near EOF", async () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    await expect(
      resolveAutoplayAdvanceEpisode({
        result: baseResult,
        title: seriesTitle,
        currentEpisode: { season: 2, episode: 5 },
        session,
        availability: nextSeasonAvailability,
      }),
    ).resolves.toEqual({ season: 3, episode: 1 });
  });

  test("does not auto-advance when autoplay is paused for the session", async () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    await expect(
      resolveAutoplayAdvanceEpisode({
        result: baseResult,
        title: seriesTitle,
        currentEpisode: { season: 2, episode: 5 },
        session: {
          ...session,
          autoplayPauseReason: "interrupted",
          autoplayPaused: true,
        },
        availability: nextSeasonAvailability,
      }),
    ).resolves.toBeNull();
  });

  test("does not auto-advance in manual playback mode", async () => {
    await expect(
      resolveAutoplayAdvanceEpisode({
        result: baseResult,
        title: seriesTitle,
        currentEpisode: { season: 2, episode: 5 },
        session: createPlaybackSessionState({ autoNextEnabled: false }),
        availability: nextSeasonAvailability,
      }),
    ).resolves.toBeNull();
  });
});

describe("explainAutoplayBlockReason", () => {
  test("explains a session pause blocker", () => {
    const session = createPlaybackSessionState({ autoNextEnabled: true });
    expect(
      explainAutoplayBlockReason({
        result: baseResult,
        title: seriesTitle,
        currentEpisode: { season: 2, episode: 5 },
        session: {
          ...session,
          autoplayPauseReason: "interrupted",
          autoplayPaused: true,
        },
        availability: nextSeasonAvailability,
      }),
    ).toBe("autoplay-paused");
  });

  test("explains not-near-end blocker for non-eof quits", () => {
    expect(
      explainAutoplayBlockReason({
        result: {
          watchedSeconds: 500,
          duration: 1200,
          endReason: "quit",
        },
        title: seriesTitle,
        currentEpisode: { season: 2, episode: 5 },
        session: createPlaybackSessionState({ autoNextEnabled: true }),
        availability: nextSeasonAvailability,
      }),
    ).toBe("not-near-end");
  });

  test("explains quit-stops-autoplay when pause policy and quit near natural end", () => {
    expect(
      explainAutoplayBlockReason({
        result: {
          watchedSeconds: 1205,
          duration: 1210,
          endReason: "quit",
        },
        title: seriesTitle,
        currentEpisode: { season: 2, episode: 5 },
        session: createPlaybackSessionState({ autoNextEnabled: true }),
        availability: nextSeasonAvailability,
        endPolicy: {
          quitNearEndBehavior: "pause",
          quitNearEndThresholdMode: "credits-or-90-percent",
        },
      }),
    ).toBe("quit-stops-autoplay");
  });

  test("explains unreleased catalogue successor blocker", () => {
    expect(
      explainAutoplayBlockReason({
        result: baseResult,
        title: seriesTitle,
        currentEpisode: { season: 1, episode: 7 },
        session: createPlaybackSessionState({ autoNextEnabled: true }),
        availability: {
          previousEpisode: null,
          nextEpisode: null,
          nextSeasonEpisode: null,
          upcomingNext: { season: 1, episode: 8, airDate: "3099-01-01", name: "Soon" },
          animeNextReleaseUnknown: false,
          tmdbUnavailable: false,
        },
      }),
    ).toBe("next-episode-not-released-yet");
  });

  test("explains anime uncertain-next blocker", () => {
    expect(
      explainAutoplayBlockReason({
        result: baseResult,
        title: seriesTitle,
        currentEpisode: { season: 1, episode: 11 },
        session: createPlaybackSessionState({ autoNextEnabled: true }),
        availability: {
          previousEpisode: null,
          nextEpisode: null,
          nextSeasonEpisode: null,
          upcomingNext: null,
          animeNextReleaseUnknown: true,
          tmdbUnavailable: false,
        },
      }),
    ).toBe("anime-next-uncertain");
  });

  test("falls back to no-next when the catalogue reports a true tail", () => {
    expect(
      explainAutoplayBlockReason({
        result: baseResult,
        title: seriesTitle,
        currentEpisode: { season: 1, episode: 8 },
        session: createPlaybackSessionState({ autoNextEnabled: true }),
        availability: {
          previousEpisode: null,
          nextEpisode: null,
          nextSeasonEpisode: null,
          upcomingNext: null,
          animeNextReleaseUnknown: false,
          tmdbUnavailable: false,
        },
      }),
    ).toBe("no-next-episode");
  });
});

describe("explainAutoplayNoNextEpisodeCatalogHint", () => {
  const caughtUpAvailability: EpisodeAvailability = {
    previousEpisode: { season: 1, episode: 2 },
    nextEpisode: null,
    nextSeasonEpisode: null,
    upcomingNext: { season: 1, episode: 3, airDate: "2099-03-15", name: "Later" },
    animeNextReleaseUnknown: false,
    tmdbUnavailable: false,
  };

  test("returns a TMDB upcoming banner when autoplay is blocked only by missing next", () => {
    const args = {
      result: baseResult,
      title: seriesTitle,
      currentEpisode: { season: 1, episode: 2 },
      session: createPlaybackSessionState({ autoNextEnabled: true }),
      availability: caughtUpAvailability,
      isAnime: false,
    };
    expect(explainAutoplayBlockReason(args)).toBe("next-episode-not-released-yet");
    const hint = explainAutoplayNoNextEpisodeCatalogHint(args);
    expect(hint).toContain("S01E03");
    expect(hint).toContain("2099");
  });

  test("returns undefined when autoplay is blocked for a non-catalog reason", () => {
    const args = {
      result: baseResult,
      title: seriesTitle,
      currentEpisode: { season: 1, episode: 2 },
      session: {
        ...createPlaybackSessionState({ autoNextEnabled: true }),
        autoplayPaused: true,
        autoplayPauseReason: "user" as const,
      },
      availability: caughtUpAvailability,
      isAnime: false,
    };
    expect(explainAutoplayBlockReason(args)).toBe("autoplay-paused");
    expect(explainAutoplayNoNextEpisodeCatalogHint(args)).toBeUndefined();
  });
});

describe("syncPlaybackSessionState", () => {
  test("pulls live shell autoplay and stop-after-current state back into the playback session", () => {
    expect(
      syncPlaybackSessionState(createPlaybackSessionState({ autoNextEnabled: true }), {
        autoplaySessionPaused: true,
        stopAfterCurrent: true,
      }),
    ).toMatchObject({
      autoplayPauseReason: "user",
      autoplayPaused: true,
      stopAfterCurrent: true,
    });
  });
});
