import { describe, expect, test } from "bun:test";

import type { PlaybackResolveCoordinatorOutput } from "@/services/playback/PlaybackResolveCoordinator";
import type { PlaybackResolveInput } from "@/services/playback/PlaybackResolveService";
import { PlaybackResolveWorkService } from "@/services/playback/PlaybackResolveWorkService";
import type { ResolveWorkLedgerSnapshot } from "@/services/playback/ResolveWorkLedger";

const baseInput = (): PlaybackResolveInput => ({
  title: { id: "series-1", type: "series", name: "Series" },
  episode: { season: 1, episode: 2 },
  mode: "series",
  providerId: "vidking",
  audioPreference: "original",
  subtitlePreference: "none",
  signal: new AbortController().signal,
});

const output: PlaybackResolveCoordinatorOutput = {
  stream: {
    url: "https://example.invalid/stream.m3u8",
    headers: {},
    timestamp: Date.now(),
  },
  providerId: "vidking",
  attempts: [],
  cacheStatus: "miss",
  cacheProvenance: "fresh",
  provenance: "fresh",
};

describe("PlaybackResolveWorkService", () => {
  test("the final departing consumer forwards its reason to physical work", async () => {
    const caller = new AbortController();
    const reason = new DOMException("playback-loading-esc", "AbortError");
    let physicalSignal: AbortSignal | undefined;
    let finish!: (value: PlaybackResolveCoordinatorOutput) => void;
    let complete!: () => void;
    const completed = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const service = new PlaybackResolveWorkService(
      {
        resolve: async (input) => {
          physicalSignal = input.signal;
          return new Promise<PlaybackResolveCoordinatorOutput>((resolve) => {
            finish = resolve;
          });
        },
      },
      { onCompletedLedger: complete },
    );
    const pending = service.resolve(
      { ...baseInput(), signal: caller.signal },
      {
        intentKind: "playback",
        budgetLane: "user-blocking",
      },
    );
    const rejected = pending.catch((error: Error) => error);
    try {
      caller.abort(reason);
      expect(await rejected).toMatchObject({ name: "AbortError" });
      expect(physicalSignal?.aborted).toBe(true);
      expect(physicalSignal?.reason).toBe(reason);
    } finally {
      finish(output);
      await completed;
    }
  });

  test("recovery cannot join an earlier request that still accepts the failed URL", async () => {
    const calls: Array<readonly string[] | undefined> = [];
    const coordinator = {
      resolve: async (input: PlaybackResolveInput) => {
        calls.push(input.blockedStreamUrls);
        return output;
      },
    };
    const service = new PlaybackResolveWorkService(coordinator);
    const request = { intentKind: "playback", budgetLane: "user-blocking" } as const;
    const blocked = ["https://example.invalid/dead"];
    await Promise.all([
      service.resolve(baseInput(), request),
      service.resolve({ ...baseInput(), blockedStreamUrls: blocked }, request),
    ]);
    expect(calls).toEqual([undefined, blocked]);
  });
  test("joins exact prefetch and foreground playback onto one physical resolve", async () => {
    let calls = 0;
    let release!: (result: PlaybackResolveCoordinatorOutput) => void;
    const coordinator = {
      resolve: async () => {
        calls += 1;
        return new Promise<PlaybackResolveCoordinatorOutput>((resolve) => {
          release = resolve;
        });
      },
    };
    const service = new PlaybackResolveWorkService(coordinator);

    const prefetch = service.resolve(baseInput(), {
      intentKind: "prefetch",
      budgetLane: "near-need",
    });
    const foreground = service.resolve(baseInput(), {
      intentKind: "playback",
      budgetLane: "user-blocking",
    });
    release(output);

    const [first, joined] = await Promise.all([prefetch, foreground]);

    expect(calls).toBe(1);
    expect(first.workLedger.intents).toEqual(["prefetch", "playback"]);
    expect(joined.workLedger.joinedBudgetLanes).toEqual(["near-need", "user-blocking"]);
  });

  describe("a head start whose reader left", () => {
    const begin = () => {
      const signals: AbortSignal[] = [];
      const timers = new Set<() => void>();
      const answers: ((value: PlaybackResolveCoordinatorOutput) => void)[] = [];
      const service = new PlaybackResolveWorkService(
        {
          resolve: (input) => {
            if (input.signal) signals.push(input.signal);
            return new Promise((resolve) => answers.push(resolve));
          },
        },
        {
          startTimer: (run) => {
            timers.add(run);
            return () => timers.delete(run);
          },
        },
      );
      const reader = new AbortController();
      const headStart = service
        .resolve(
          { ...baseInput(), signal: reader.signal },
          { intentKind: "prefetch", budgetLane: "background" },
        )
        .catch(() => null);
      return { service, signals, timers, answers, reader, headStart };
    };
    const playback = { intentKind: "playback", budgetLane: "user-blocking" } as const;

    test("is taken over by playback instead of starting again", async () => {
      const { service, signals, answers, reader, timers } = begin();
      reader.abort();
      const played = service.resolve(baseInput(), playback);
      for (const run of timers) run();
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(false);
      answers[0]?.(output);
      expect((await played).providerId).toBe("vidking");
    });

    test("stops when something else is asked for", async () => {
      const { service, signals, answers, reader, timers } = begin();
      reader.abort();
      const other = service.resolve(
        { ...baseInput(), episode: { season: 1, episode: 9 } },
        playback,
      );
      expect(signals[0]?.aborted).toBe(true);
      expect(timers.size).toBe(0);
      for (const answer of answers) answer(output);
      await other;
    });

    test("stops by itself when nobody takes over, and at once on a worded reason", () => {
      const left = begin();
      left.reader.abort();
      expect(left.signals[0]?.aborted).toBe(false);
      for (const run of left.timers) run();
      expect(left.signals[0]?.aborted).toBe(true);
      const closed = begin();
      closed.reader.abort("shutdown");
      expect(closed.signals[0]?.aborted).toBe(true);
      expect(closed.timers.size).toBe(0);
    });
  });

  test("does not join download work to a matching playback resolve", async () => {
    let calls = 0;
    const service = new PlaybackResolveWorkService({
      resolve: async () => {
        calls += 1;
        return output;
      },
    });

    await Promise.all([
      service.resolve(baseInput(), { intentKind: "playback", budgetLane: "user-blocking" }),
      service.resolve(baseInput(), { intentKind: "download", budgetLane: "background" }),
    ]);

    expect(calls).toBe(2);
  });

  test("reports completed resolve work ledgers", async () => {
    const completed: ResolveWorkLedgerSnapshot[] = [];
    const service = new PlaybackResolveWorkService(
      {
        resolve: async () => output,
      },
      {
        onCompletedLedger: (ledger) => completed.push(ledger),
      },
    );

    const result = await service.resolve(baseInput(), {
      intentKind: "playback",
      budgetLane: "user-blocking",
    });

    expect(completed).toHaveLength(1);
    expect(completed[0]).toEqual(result.workLedger);
    expect(completed[0]).toMatchObject({ outcome: "resolved", intents: ["playback"] });
  });

  test("prefetch returns successful provider identity with the stream", async () => {
    const service = new PlaybackResolveWorkService({
      resolve: async () => ({
        ...output,
        providerId: "rivestream",
        cacheProvenance: "fresh",
      }),
    });

    const result = await service.prefetch(baseInput(), { budgetLane: "near-need" });

    expect(result).toEqual({
      stream: {
        url: "https://example.invalid/stream.m3u8",
        headers: {},
        timestamp: output.stream!.timestamp,
        cacheProvenance: "fresh",
      },
      providerId: "rivestream",
      cacheProvenance: "fresh",
    });
  });

  test("prefetch returns null when resolve yields no stream", async () => {
    const service = new PlaybackResolveWorkService({
      resolve: async () => ({
        ...output,
        stream: null,
        providerId: "vidking",
        cacheProvenance: "fresh",
      }),
    });

    expect(await service.prefetch(baseInput(), { budgetLane: "near-need" })).toBeNull();
  });

  test("detaches an aborted prefetch consumer without aborting joined foreground work", async () => {
    const prefetchController = new AbortController();
    let physicalSignal: AbortSignal | undefined;
    let release!: (result: PlaybackResolveCoordinatorOutput) => void;
    const service = new PlaybackResolveWorkService({
      resolve: async (input) => {
        physicalSignal = input.signal;
        return new Promise<PlaybackResolveCoordinatorOutput>((resolve) => {
          release = resolve;
        });
      },
    });
    const prefetch = service.resolve(
      { ...baseInput(), signal: prefetchController.signal },
      { intentKind: "prefetch", budgetLane: "near-need" },
    );
    const foreground = service.resolve(baseInput(), {
      intentKind: "playback",
      budgetLane: "user-blocking",
    });

    prefetchController.abort();
    release(output);

    await expect(prefetch).rejects.toMatchObject({ name: "AbortError" });
    expect((await foreground).stream?.url).toContain("stream.m3u8");
    expect(physicalSignal?.aborted).toBe(false);
  });

  test("a consumer arriving after every consumer left starts a fresh resolve", async () => {
    const signals: AbortSignal[] = [];
    const releases: ((result: PlaybackResolveCoordinatorOutput) => void)[] = [];
    const service = new PlaybackResolveWorkService({
      resolve: async (input) => {
        signals.push(input.signal);
        return new Promise<PlaybackResolveCoordinatorOutput>((resolve) => {
          releases.push(resolve);
        });
      },
    });
    const leaving = new AbortController();
    const abandoned = service
      .resolve(
        { ...baseInput(), signal: leaving.signal },
        { intentKind: "prefetch", budgetLane: "near-need" },
      )
      .catch((error: Error) => error);
    await Promise.resolve();
    leaving.abort();
    expect(await abandoned).toMatchObject({ name: "AbortError" });
    expect(signals[0]?.aborted).toBe(true);

    // The cancelled resolve has not settled yet; joining it would hand the
    // new consumer a cancellation it never asked for.
    const fresh = service.resolve(baseInput(), {
      intentKind: "playback",
      budgetLane: "user-blocking",
    });
    await Promise.resolve();
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);
    releases[1]?.(output);
    releases[0]?.(output);
    expect((await fresh).workLedger.intents).toEqual(["playback"]);
  });

  test("a caller after a disable never joins a resolve started while addons were on", async () => {
    let calls = 0;
    let addonsAvailable = true;
    const releases: Array<(result: PlaybackResolveCoordinatorOutput) => void> = [];
    const coordinator = {
      resolve: async () => {
        calls += 1;
        return new Promise<PlaybackResolveCoordinatorOutput>((resolve) => {
          releases.push(resolve);
        });
      },
    };
    const service = new PlaybackResolveWorkService(coordinator, {
      stremioAddonsAvailable: () => addonsAvailable,
    });

    const held = service.resolve(baseInput(), {
      intentKind: "playback",
      budgetLane: "user-blocking",
    });
    // The feature went off while the first resolve is still in flight — the
    // identical caller starting now must run its own work, not inherit the
    // pre-disable flight's addon-era result.
    addonsAvailable = false;
    const second = service.resolve(baseInput(), {
      intentKind: "playback",
      budgetLane: "user-blocking",
    });

    expect(calls).toBe(2);
    releases.forEach((release) => release(output));
    await Promise.all([held, second]);
  });
});

test("a manual or pinned start cannot join a speculative race for the same title", async () => {
  const service = new PlaybackResolveWorkService({
    resolve: async (input) => ({
      ...output,
      providerId:
        input.recoveryMode === "manual" || input.keepPrimaryFirst ? input.providerId : "other",
    }),
  });
  const request = { intentKind: "playback", budgetLane: "user-blocking" } as const;
  const runs = await Promise.all([
    service.resolve(baseInput(), request),
    service.resolve({ ...baseInput(), recoveryMode: "manual" }, request),
    service.resolve({ ...baseInput(), keepPrimaryFirst: true }, request),
  ]);
  expect(runs.map((run) => run.providerId)).toEqual(["other", "vidking", "vidking"]);
  expect(new Set(runs.map((run) => run.workLedger.resolveWorkKey)).size).toBe(3);
});
