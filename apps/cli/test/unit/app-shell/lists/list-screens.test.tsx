import { afterEach, describe, expect, test } from "bun:test";

import { CalendarList } from "@/app-shell/lists/calendar-list";
import { DownloadsList } from "@/app-shell/lists/downloads-list";
import { PlaylistsList } from "@/app-shell/lists/playlists-list";
import { YoutubeList } from "@/app-shell/lists/youtube-list";
import { browseRowMutations } from "@/app/search/browse-row-mutations";
import type { Container } from "@/container";
import { QueueService } from "@/domain/queue/QueueService";
import type { SessionUndoRevertResult } from "@/domain/undo/session-undo-journal";
import { DurablePlaylistService } from "@/services/playlists/DurablePlaylistService";
import {
  openKunaiDatabase,
  PlaylistsRepository,
  QueueRepository,
  runMigrations,
} from "@kunai/storage";
import type { ReactNode } from "react";
import { act } from "react";

import { InListHost, listHostFixture } from "../../../support/list-host-fixture";
import { renderWithPointer } from "../../../support/pointer-render";
import { waitUntil } from "../../../support/wait-until";

const RIGHT = "\u001b[C";
const DOWN = "\u001b[B";
const DEL = "\u001b[3~";

const TABS = [{ id: "playlists", label: "Playlists" }];

let unmount = () => {};
afterEach(() => unmount());

function show(screen: ReactNode, host = listHostFixture()) {
  const ui = renderWithPointer(<InListHost host={host}>{screen}</InListHost>, {
    columns: 120,
    rows: 34,
  });
  let mounted = true;
  unmount = () => {
    if (mounted) act(() => ui.unmount());
    mounted = false;
  };
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      await act(async () => {
        ui.stdin.enqueue(key);
        await Promise.resolve();
      });
    }
  };
  const see = (text: string) =>
    waitUntil(() => ui.lastFrame().includes(text), {
      label: text,
      tick: async () => {
        await act(async () => {
          await new Promise((resolve) => setImmediate(resolve));
        });
      },
    });
  return { ui, press, see };
}

/** Only what a screen in a list host reads when the profile is empty. */
const EMPTY_PROFILE = {
  stateManager: { getState: () => ({ playbackStatus: "idle" }) },
  listService: { isInWatchlist: () => false, isInFavorites: () => false },
  followedTitleRepository: { get: () => undefined, listByPreference: () => [] },
  historyRepository: {
    listByTitle: () => [],
    listByTitleIds: () => [],
    listLatestByTitle: () => [],
  },
  config: { downloadsEnabled: true, protectedDownloadJobIds: [], getRaw: () => ({}) },
};

describe("calendar", () => {
  function setup(load: (signal: AbortSignal | undefined) => Promise<readonly unknown[]>) {
    const visits: unknown[] = [];
    const container = {
      ...EMPTY_PROFILE,
      timelineService: {
        loadReleaseWindow: (_mode: string, _days: number, signal?: AbortSignal) => load(signal),
        loadMovieReleaseWindow: (_days: number, signal?: AbortSignal) => load(signal),
      },
      config: {
        ...EMPTY_PROFILE.config,
        update: async (patch: unknown) => void visits.push(patch),
        save: async () => {},
      },
      // SAFETY: deliberately partial — an empty profile and a schedule source.
    } as unknown as Container;
    return { visits, container };
  }

  test("a schedule that did not load says so, and Enter tries again", async () => {
    let loads = 0;
    const { container } = setup(async () => {
      loads += 1;
      throw new Error("ECONNRESET");
    });
    const { press, see } = show(<CalendarList container={container} initialTab="all" />);
    await see("The calendar did not load");
    const before = loads;
    await press("\r");
    await waitUntil(() => loads > before, { label: "another try" });
    await see("The calendar did not load");
  });

  test("closing it stops the request, the minute clock, and remembers nothing it never showed", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const { container, visits } = setup((signal) => {
      signals.push(signal);
      return new Promise(() => {});
    });
    const running = new Set<unknown>();
    const { setInterval: start, clearInterval: stop } = globalThis;
    globalThis.setInterval = ((run: () => void, ms: number) => {
      const id = start(run, ms);
      if (ms === 60_000) running.add(id);
      return id;
      // SAFETY: same call, only counted.
    }) as typeof setInterval;
    globalThis.clearInterval = ((id: ReturnType<typeof setInterval>) => {
      running.delete(id);
      stop(id);
      // SAFETY: same call, only counted.
    }) as typeof clearInterval;
    try {
      show(<CalendarList container={container} initialTab="all" />);
      await waitUntil(() => signals.length > 0, { label: "the request" });
      expect(running.size).toBe(1);
      unmount();
      expect(signals.every((signal) => signal?.aborted)).toBe(true);
      expect(running.size).toBe(0);
      expect(visits).toEqual([]);
    } finally {
      globalThis.setInterval = start;
      globalThis.clearInterval = stop;
    }
  });

  test("offline it asks for nothing", async () => {
    let loads = 0;
    const { container } = setup(async () => {
      loads += 1;
      return [];
    });
    const { see } = show(
      <CalendarList container={container} initialTab="all" />,
      listHostFixture({ online: false }),
    );
    await see("You are offline");
    expect(loads).toBe(0);
  });

  test("having looked is what home counts new episodes from", async () => {
    const { container, visits } = setup(async () => []);
    const { see } = show(<CalendarList container={container} initialTab="yours" />);
    await see("Nothing of yours this week");
    unmount();
    expect(visits).toEqual([{ lastCalendarVisitAt: expect.any(Number) }]);
  });
});

describe("downloads", () => {
  type Progress = { type: "progress"; jobId: string; speedLabel?: string };
  function downloadQueue(service: {
    listActive: () => readonly object[];
    onEvent: (listener: (event: Progress) => void) => () => void;
    retry?: (id: string) => Promise<void>;
    kickQueue?: () => void;
  }) {
    // SAFETY: the queue only reads the supplied jobs, subscribes to progress,
    // and calls retry and kickQueue when the test presses Try again.
    return {
      ...EMPTY_PROFILE,
      offlineLibraryService: { listCompletedEntries: async () => [] },
      offlineTitlePolicies: { get: () => undefined },
      downloadService: {
        listFailed: () => [],
        freeBytes: async () => 5_000_000_000,
        ...service,
      },
    } as unknown as Container;
  }

  test("a burst of progress is one redraw, and closing the list lets go of it", async () => {
    let emit: (event: Progress) => void = () => {};
    let listening = 0;
    let reads = 0;
    const job = {
      id: "j1",
      titleId: "tmdb:1",
      titleName: "Dark",
      mediaKind: "series",
      contentType: "series",
      season: 1,
      episode: 2,
      status: "running",
      progressPercent: 10,
    };
    const container = downloadQueue({
      listActive: () => {
        reads += 1;
        return [{ ...job }];
      },
      onEvent: (listener) => {
        emit = listener;
        listening += 1;
        return () => void (listening -= 1);
      },
    });
    const { see } = show(<DownloadsList container={container} initialTab="queue" />);
    await see("10%");
    await see("GB free");
    const before = reads;
    for (let percent = 11; percent < 60; percent += 1) {
      job.progressPercent = percent;
      emit({ type: "progress", jobId: "j1", speedLabel: "3 MB/s" });
    }
    await see("59%, 3 MB/s");
    expect(reads - before).toBeLessThan(5);
    emit({ type: "progress", jobId: "j1" });
    unmount();
    const after = reads;
    expect(listening).toBe(0);
    await new Promise((resolve) => setImmediate(resolve));
    expect(reads).toBe(after);
  });

  test("a disk-full paused download offers Try again and retries on Enter", async () => {
    const retried: string[] = [];
    let kicked = 0;
    const pausedJob = {
      id: "j-space",
      titleId: "tmdb:1",
      titleName: "Dark",
      mediaKind: "series",
      contentType: "series",
      season: 1,
      episode: 1,
      status: "queued",
      progressPercent: 0,
      errorMessage:
        "Download paused because the download volume ran out of space. Free space, then retry it from /downloads.",
      nextRetryAt: "2099-01-01T00:00:00.000Z",
    };
    const container = downloadQueue({
      listActive: () => [pausedJob],
      retry: async (id) => {
        retried.push(id);
      },
      kickQueue: () => {
        kicked += 1;
      },
      onEvent: () => () => {},
    });
    const { press, see } = show(<DownloadsList container={container} initialTab="queue" />);
    await see("Waiting for more space on this disk");
    await see("Try again");
    await press("\r");
    await waitUntil(() => retried.length === 1, { label: "retry called" });
    expect(retried).toEqual(["j-space"]);
    expect(kicked).toBe(1);
  });
});

describe("playlists", () => {
  function setup() {
    const db = openKunaiDatabase(":memory:");
    runMigrations(db, "data");
    let n = 0;
    const service = new DurablePlaylistService(new PlaylistsRepository(db), {
      now: () => "2026-05-17T00:00:00.000Z",
      id: (prefix) => `${prefix}-${++n}`,
    });
    const queues = new QueueRepository(db);
    queues.createQueueSession({
      id: "s",
      status: "active",
      createdAt: "2026-05-17T00:00:00.000Z",
      updatedAt: "2026-05-17T00:00:00.000Z",
    });
    const playlist = service.createPlaylist("Evening");
    for (const title of ["Alpha", "Beta", "Gamma"]) {
      service.addItem(playlist.id, { titleId: title, mediaKind: "movie", title });
    }
    const undo: { revert: () => SessionUndoRevertResult }[] = [];
    const container = {
      ...EMPTY_PROFILE,
      durablePlaylistService: service,
      queueService: new QueueService(queues, "s"),
      featureFlags: { playlistSharing: false },
      sessionUndo: {
        subscribe: () => () => {},
        recordInverse: (entry: (typeof undo)[number]) => undo.push(entry),
      },
      // SAFETY: deliberately partial — real playlists and queue on an empty profile.
    } as unknown as Container;
    return { container, service, playlist, undo, db };
  }

  test("a legacy YouTube movie can be removed directly from search or a channel", async () => {
    const { container, db } = setup();
    const legacy = {
      title: "Field notes",
      titleId: "youtube:abcdefghijk",
      externalIds: { youtubeId: "abcdefghijk" },
      mediaKind: "movie",
      contentType: "movie",
      source: "search",
    } as const;
    Object.assign(container, {
      sessionUndo: undefined,
      providerRegistry: {
        get: () => ({
          listEpisodes: async () => [
            { index: 1, name: legacy.title, label: "#1", externalIds: legacy.externalIds },
          ],
        }),
      },
    });
    try {
      const { queueService } = container;
      const search = browseRowMutations(container, () => {});
      const row = {
        id: legacy.titleId,
        externalIds: legacy.externalIds,
        title: legacy.title,
        type: "movie",
        resolvedLane: "youtube",
        year: "",
        posterPath: null,
        overview: "",
      } as const;
      queueService.enqueue(legacy);
      expect(search.isQueued?.(row)).toBe(true);
      await search.onQueueSelected?.(row);
      expect(queueService.getUnplayed()).toHaveLength(0);
      queueService.enqueue(legacy);
      const { press, see } = show(
        <YoutubeList
          container={container}
          collection={{ id: "youtube-channel:@author", title: "Channel" }}
        />,
      );
      await see("Queued");
      await press("\x0e");
      expect(queueService.getUnplayed()).toHaveLength(0);
      const movie = queueService.enqueue({
        ...legacy,
        titleId: "tmdb:100",
        externalIds: { tmdbId: "100" },
      });
      expect(movie.mediaKind).toBe("movie");
    } finally {
      unmount();
      db.close();
    }
  });

  test("queue two uploads and remove the second without leaving the channel", async () => {
    const { container, db } = setup();
    Object.assign(container, {
      sessionUndo: undefined,
      providerRegistry: {
        get: () => ({
          listEpisodes: async () =>
            ["abcdefghijk", "12345678901"].map((youtubeId, index) => ({
              name: "Upload " + (index + 1),
              index: index + 1,
              label: "#" + (index + 1),
              externalIds: { youtubeId },
            })),
        }),
      },
    });
    try {
      const { press, see } = show(
        <YoutubeList
          container={container}
          collection={{ title: "Field notes", id: "youtube-channel:@author" }}
        />,
      );
      await see("Upload 1");
      await press("\x0e", DOWN, "\x0e");
      expect(container.queueService.getUnplayed().map((item) => item.titleId)).toEqual([
        "youtube:abcdefghijk",
        "youtube:12345678901",
      ]);
      await press("\x0e");
      await see("Removed from Queue");
      expect(container.queueService.getUnplayed().map((item) => item.mediaKind)).toEqual(["video"]);
      await see("Field notes");
    } finally {
      unmount();
      db.close();
    }
  });

  test("deleting one is one key, and undo brings its titles back in order", async () => {
    const { container, service, playlist, undo, db } = setup();
    const { press, see } = show(
      <PlaylistsList container={container} tabs={TABS} tab="playlists" onTab={() => {}} />,
    );
    await see("Evening");
    await see("3 titles");
    await press(DEL);
    await see("No playlists yet");
    expect(service.listPlaylists()).toEqual([]);
    expect(undo[0]?.revert()).toEqual({ kind: "reverted" });
    expect(service.listItems(playlist.id).map((item) => item.title)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);
    unmount();
    db.close();
  });

  test("shuffle is right under Play", async () => {
    const { container, db } = setup();
    const { press, see, ui } = show(
      <PlaylistsList container={container} tabs={TABS} tab="playlists" onTab={() => {}} />,
    );
    await see("Shuffle");
    const lines = ui.lastFrame().split("\n");
    const row = (label: string) => lines.findIndex((line) => line.includes(label));
    expect(row("Shuffle")).toBe(row("Play  Enter") + 1);
    await press(RIGHT, DOWN);
    unmount();
    db.close();
  });
});
