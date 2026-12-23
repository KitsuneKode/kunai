import { describe, expect, test } from "bun:test";

import {
  buildMpvRemediation,
  gatePlaybackDependencies,
} from "@/app/playback/playback-dependency-gate";
import { PlaybackPhase } from "@/app/playback/PlaybackPhase";
import type { PhaseContext } from "@/app/session/Phase";
import { QueueService } from "@/domain/queue/QueueService";
import { openKunaiDatabase, QueueRepository, runMigrations } from "@kunai/storage";

describe("buildMpvRemediation", () => {
  test.each([
    ["pacman", "sudo pacman -S mpv"],
    ["apt", "sudo apt install mpv"],
    ["dnf", "sudo dnf install mpv"],
    ["zypper", "sudo zypper install mpv"],
  ])("Linux guidance uses %s when available", (manager, command) => {
    const remediation = buildMpvRemediation("linux", (tool) => (tool === manager ? tool : null));
    expect(remediation.platform).toBe("linux");
    expect(remediation.commands).toEqual([command]);
  });

  test("macOS guidance uses brew", () => {
    const remediation = buildMpvRemediation("darwin");
    expect(remediation.platform).toBe("darwin");
    expect(remediation.commands).toContain("brew install mpv");
  });

  test("Windows guidance installs real mpv, not mpv.net", () => {
    const remediation = buildMpvRemediation("win32");
    expect(remediation.platform).toBe("win32");
    expect(remediation.commands).toContain("winget install --id mpv-player.mpv-CI.MSVC -e");
    // mpv.net ships mpvnet.exe; the runtime probe looks for `mpv`.
    expect(remediation.commands.join(" ")).not.toContain("mpv.net");
  });
});

describe("gatePlaybackDependencies", () => {
  test("missing Android intent support gives mobile player guidance instead of desktop mpv", async () => {
    const result = await gatePlaybackDependencies({
      player: { isAvailable: async () => false },
      playerMode: { kind: "android-handoff", target: "vlc" },
      platform: "linux",
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected blocked playback");
    expect(result.dependency).toBe("android-intent");
    expect(result.problem.cause).toBe("android-intent-launcher-missing");
    expect(result.problem.userMessage).toContain("termux-am");
    expect(result.problem.userMessage).toContain("VLC");
    expect(result.problem.userMessage).not.toContain("apt install mpv");
    expect(result.remediation.platform).toBe("android");
  });

  test("missing desktop VLC names VLC, its decoder plugin, and the mpv way out", async () => {
    const result = await gatePlaybackDependencies({
      player: { isAvailable: async () => false },
      playerMode: { kind: "managed-vlc" },
      platform: "linux",
      which: (tool) => (tool === "pacman" ? tool : null),
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected blocked playback");
    expect(result.dependency).toBe("vlc");
    expect(result.problem.cause).toBe("vlc-missing");
    expect(result.problem.userMessage).toContain("--player mpv");
    expect(result.problem.userMessage).toContain("sudo pacman -S vlc vlc-plugin-ffmpeg");
    expect(result.remediation.commands).toContain("sudo pacman -S vlc vlc-plugin-ffmpeg");
    expect(result.problem.userMessage).not.toContain("apt install mpv");
  });

  test("missing mpv blocks playback with Linux guidance", async () => {
    const result = await gatePlaybackDependencies({
      player: { isAvailable: async () => false },
      platform: "linux",
      which: (tool) => (tool === "apt" ? tool : null),
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected blocked playback");
    expect(result.dependency).toBe("mpv");
    expect(result.problem.cause).toBe("mpv-missing");
    expect(result.problem.userMessage).toContain("apt install mpv");
    expect(result.remediation.platform).toBe("linux");
  });

  test("missing mpv blocks playback with macOS guidance", async () => {
    const result = await gatePlaybackDependencies({
      player: { isAvailable: async () => false },
      platform: "darwin",
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected blocked playback");
    expect(result.problem.cause).toBe("mpv-missing");
    expect(result.problem.userMessage).toContain("brew install mpv");
  });

  test("missing mpv blocks playback with Windows guidance", async () => {
    const result = await gatePlaybackDependencies({
      player: { isAvailable: async () => false },
      platform: "win32",
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected blocked playback");
    expect(result.problem.cause).toBe("mpv-missing");
    expect(result.problem.userMessage).toContain("winget install --id mpv-player.mpv-CI.MSVC -e");
  });

  test("available mpv passes the gate", async () => {
    const result = await gatePlaybackDependencies({
      player: { isAvailable: async () => true },
      platform: "linux",
    });
    expect(result).toEqual({ ok: true });
  });
});

describe("PlaybackPhase mpv dependency boundary", () => {
  test("missing mpv returns to results without provider resolve or history checkpoints", async () => {
    let providerResolveCalls = 0;
    let historyCheckpointStarts = 0;
    let providerRegistryReads = 0;
    let historyReads = 0;
    const recorded: Array<{ message?: string; context?: Record<string, unknown> }> = [];
    const dispatched: Array<{ type: string; status?: string; detail?: string | null }> = [];

    const context = {
      signal: new AbortController().signal,
      container: {
        providerRegistry: {
          get: () => {
            providerRegistryReads += 1;
            return {
              resolve: async () => {
                providerResolveCalls += 1;
                throw new Error("provider must stay untouched");
              },
              listEpisodes: async () => {
                providerResolveCalls += 1;
                throw new Error("provider must stay untouched");
              },
            };
          },
        },
        stateManager: {
          getState: () => ({
            provider: "allanime",
            mode: "anime",
            autoplaySessionPaused: false,
            stopAfterCurrent: false,
            providerSwitchSeq: 0,
            currentTitle: null,
            currentEpisode: null,
            videoMeta: null,
          }),
          dispatch: (event: { type: string; status?: string; detail?: string | null }) => {
            dispatched.push(event);
          },
          subscribe: () => () => {},
        },
        logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} },
        historyRepository: {
          getLatestForTitleIdentity: () => {
            historyReads += 1;
            return null;
          },
          getResumeOffer: () => {
            historyReads += 1;
            return null;
          },
        },
        config: {
          autoNext: false,
          quitNearEndThresholdMode: "default",
          provider: "allanime",
          animeProvider: "allanime",
        },
        cacheStore: {},
        diagnosticsService: {
          record: (event: { message?: string; context?: Record<string, unknown> }) => {
            recorded.push(event);
          },
        },
        playerControl: {
          getActive: () => null,
          consumeLastAction: () => null,
          setActive: () => {},
        },
        player: {
          isAvailable: async () => false,
          releasePersistentSession: async () => {},
          killActiveMpvProcessesSync: () => {},
          beginShutdown: () => {},
        },
        workControl: { setActive: () => {}, beginLaunch: () => {}, endLaunch: () => {} },
        episodePlaybackSelection: {
          get: () => null,
          set: async () => {},
        },
        titlePlaybackSource: {
          get: () => null,
          set: async () => {},
        },
        queueService: null,
        providerHealth: { get: () => null },
        presence: {
          updatePlayback: async () => {},
          clearPlayback: async () => {},
        },
        playbackHistoryLedgerFactory: () => {
          historyCheckpointStarts += 1;
          return {
            start: () => {
              historyCheckpointStarts += 1;
            },
          };
        },
      },
    } as unknown as PhaseContext;

    const result = await new PlaybackPhase().execute(
      { id: "anilist:1", type: "series", name: "Demo", isAnime: true },
      context,
    );

    expect(result).toEqual({ status: "success", value: "back_to_results" });
    expect(dispatched[0]).toMatchObject({ type: "SET_PLAYBACK_STATUS", status: "loading" });
    expect(dispatched[1]).toMatchObject({
      type: "SET_PLAYBACK_FEEDBACK",
      detail: "Preparing playback",
    });
    expect(providerResolveCalls).toBe(0);
    expect(historyCheckpointStarts).toBe(0);
    expect(providerRegistryReads).toBe(0);
    expect(historyReads).toBe(0);
    expect(
      recorded.some(
        (event) =>
          event.context?.cause === "mpv-missing" ||
          event.message?.toLowerCase().includes("mpv") === true,
      ),
    ).toBe(true);
  });

  test("claimed queue intent + missing mpv rolls back to pending and sets playback problem", async () => {
    const db = openKunaiDatabase(":memory:");
    runMigrations(db, "data");
    const repo = new QueueRepository(db);
    repo.createQueueSession({
      id: "s",
      status: "active",
      createdAt: "2026-07-21T00:00:00.000Z",
      updatedAt: "2026-07-21T00:00:00.000Z",
    });
    const queueService = new QueueService(repo, "s");
    const entry = queueService.enqueue({
      title: "Demo",
      mediaKind: "anime",
      titleId: "anilist:1",
      absoluteEpisode: 1,
      source: "manual",
    });
    const intent = queueService.beginPlayback(entry.id, "2026-07-21T12:00:00.000Z");
    expect(intent).toBeDefined();
    expect(repo.getById(entry.id)?.status).toBe("in-flight");

    const dispatches: Array<{ type: string; problem?: { cause?: string } }> = [];
    const context = {
      signal: new AbortController().signal,
      container: {
        providerRegistry: {
          get: () => {
            throw new Error("provider must stay untouched");
          },
        },
        stateManager: {
          getState: () => ({
            provider: "allanime",
            mode: "anime",
            autoplaySessionPaused: false,
            stopAfterCurrent: false,
            providerSwitchSeq: 0,
            currentTitle: null,
            currentEpisode: null,
            videoMeta: null,
          }),
          dispatch: (event: { type: string; problem?: { cause?: string } }) => {
            dispatches.push(event);
          },
          subscribe: () => () => {},
        },
        logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} },
        historyRepository: {
          getLatestForTitleIdentity: () => null,
          getResumeOffer: () => null,
        },
        config: {
          autoNext: false,
          quitNearEndThresholdMode: "default",
          provider: "allanime",
          animeProvider: "allanime",
        },
        cacheStore: {},
        diagnosticsService: { record: () => {} },
        playerControl: {
          getActive: () => null,
          consumeLastAction: () => null,
          setActive: () => {},
        },
        player: {
          isAvailable: async () => false,
          releasePersistentSession: async () => {},
          killActiveMpvProcessesSync: () => {},
          beginShutdown: () => {},
        },
        workControl: { setActive: () => {}, beginLaunch: () => {}, endLaunch: () => {} },
        episodePlaybackSelection: {
          get: () => null,
          set: async () => {},
        },
        titlePlaybackSource: {
          get: () => null,
          set: async () => {},
        },
        queueService,
        providerHealth: { get: () => null },
        presence: {
          updatePlayback: async () => {},
          clearPlayback: async () => {},
        },
        playbackHistoryLedgerFactory: () => ({
          start: () => {
            throw new Error("history must stay untouched");
          },
        }),
      },
    } as unknown as PhaseContext;

    const result = await new PlaybackPhase().execute(
      {
        id: "anilist:1",
        type: "series",
        name: "Demo",
        isAnime: true,
        queuePlaybackIntent: intent!,
      },
      context,
    );

    expect(result).toEqual({ status: "success", value: "back_to_results" });
    expect(repo.getById(entry.id)?.status).toBe("pending");
    expect(
      dispatches.some(
        (event) => event.type === "SET_PLAYBACK_PROBLEM" && event.problem?.cause === "mpv-missing",
      ),
    ).toBe(true);

    db.close();
  });
});
