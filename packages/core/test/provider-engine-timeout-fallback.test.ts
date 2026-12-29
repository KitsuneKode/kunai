import { afterEach, beforeEach, expect, jest, test } from "bun:test";

import { ProviderHttpError } from "@kunai/types";

import {
  createProviderEngine,
  defineProviderManifest,
  videoKeepsUp,
  VIDEO_SAMPLE_BYTES,
  type CoreProviderModule,
  type ProviderEngineEvent,
  type ProviderEngineOptions,
} from "../src/index";
import { sleepWithAbort } from "../src/provider-engine-helpers";
import { ProviderResolveAbortError } from "../src/resolver";

// A timed-out attempt already spent the whole attempt window. Retrying it buys
// the same window again while an untried candidate waits, which is how one hung
// provider used to eat 24s of the 45s balanced budget. These tests drive the
// engine's own attempt timer with fake time, so nothing waits on the wall clock.

const INPUT = {
  title: { id: "550", kind: "movie", title: "Demo" },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
} as const;

function manifest(id: string) {
  return defineProviderManifest({
    id,
    displayName: id,
    description: "Test",
    domain: `${id}.example.test`,
    recommended: true,
    mediaKinds: ["movie", "series"],
    capabilities: ["source-resolve"],
    runtimePorts: [
      {
        runtime: "direct-http",
        operations: ["resolve-stream"],
        browserSafe: false,
        relaySafe: false,
        localOnly: true,
      },
    ],
    cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: ["provider"] },
    browserSafe: false,
    relaySafe: false,
  });
}

/** Never answers on its own; settles only when the engine aborts it. */
function hungModule(id: string): CoreProviderModule {
  return {
    providerId: id,
    manifest: manifest(id),
    resolve: (_input, context) =>
      new Promise((_resolve, reject) => {
        context.signal?.addEventListener("abort", () => reject(new Error(`${id} aborted`)), {
          once: true,
        });
      }),
  };
}

function instantModule(id: string): CoreProviderModule {
  return {
    providerId: id,
    manifest: manifest(id),
    async resolve(input, context) {
      return {
        status: "resolved",
        providerId: id,
        selectedStreamId: `stream:${id}`,
        streams: [
          {
            id: `stream:${id}`,
            providerId: id,
            url: `https://cdn.example.test/${id}.m3u8`,
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: `trace:${id}`,
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
}

const ATTEMPT_TIMEOUT_MS = 1_000;

function engineWith(
  modules: readonly CoreProviderModule[],
  options: Partial<ProviderEngineOptions> = {},
) {
  return createProviderEngine({
    modules,
    maxAttempts: 2,
    attemptTimeoutMs: ATTEMPT_TIMEOUT_MS,
    retryDelayMs: 0,
    ...options,
  });
}

/** Advance fake time in small steps until the resolve settles; returns ms spent. */
async function runWithFakeTime<T>(pending: Promise<T>): Promise<{ value: T; elapsedMs: number }> {
  const stepMs = 50;
  const state = { settled: false };
  pending.then(
    () => (state.settled = true),
    () => (state.settled = true),
  );
  let elapsedMs = 0;
  for (let step = 0; step < 400 && !state.settled; step += 1) {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    if (state.settled) break;
    jest.advanceTimersByTime(stepMs);
    elapsedMs += stepMs;
  }
  return { value: await pending, elapsedMs };
}

function attemptsStarted(events: readonly ProviderEngineEvent[], providerId: string): number {
  return events.filter(
    (event) => event.type === "provider-attempt-started" && event.providerId === providerId,
  ).length;
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

test.each(["blocked", "rate-limited"] as const)(
  "a %s source yields to an untried fallback before retrying",
  async (code) => {
    const base = instantModule("refused");
    const refused: CoreProviderModule = {
      ...base,
      async resolve(input, context) {
        const result = await base.resolve(input, context);
        return {
          ...result,
          status: "exhausted",
          streams: [],
          selectedStreamId: undefined,
          failures: [
            {
              providerId: "refused",
              code,
              retryable: true,
              at: context.now(),
              message: "upstream refused playback",
            },
          ],
        };
      },
    };
    for (const hedgeDelayMs of [0, 100]) {
      const events: ProviderEngineEvent[] = [];
      const engine = engineWith([refused, instantModule("backup")], { hedgeDelayMs });
      const { value } = await runWithFakeTime(
        engine.resolveWithFallback(INPUT, ["refused", "backup"], undefined, (event) =>
          events.push(event),
        ),
      );
      expect(value.providerId).toBe("backup");
      expect(attemptsStarted(events, "refused")).toBe(1);
    }
  },
);

test("sequential fallback moves on after a timeout instead of retrying the hung provider", async () => {
  const events: ProviderEngineEvent[] = [];
  const engine = engineWith([hungModule("hung"), instantModule("backup")]);

  const { value, elapsedMs } = await runWithFakeTime(
    engine.resolveWithFallback(INPUT, ["hung", "backup"], undefined, (event) => events.push(event)),
  );

  expect(value.providerId).toBe("backup");
  expect(attemptsStarted(events, "hung")).toBe(1);
  expect(value.attempts[0]?.failure?.code).toBe("timeout");
  // The timeout result keeps its trace so diagnostics still see what happened.
  expect(value.attempts[0]?.result?.healthDelta?.outcome).toBe("timeout");
  expect(elapsedMs).toBeLessThan(2 * ATTEMPT_TIMEOUT_MS);
});

test("hedged fallback hands a timed-out slot to the next untried candidate", async () => {
  const events: ProviderEngineEvent[] = [];
  const engine = engineWith([hungModule("hung-a"), hungModule("hung-b"), instantModule("backup")], {
    hedgeDelayMs: 100,
    maxConcurrentCandidates: 2,
  });

  const { value, elapsedMs } = await runWithFakeTime(
    engine.resolveWithFallback(INPUT, ["hung-a", "hung-b", "backup"], undefined, (event) =>
      events.push(event),
    ),
  );

  expect(value.providerId).toBe("backup");
  expect(attemptsStarted(events, "hung-a")).toBe(1);
  expect(elapsedMs).toBeLessThan(2 * ATTEMPT_TIMEOUT_MS);
});

test("the last candidate keeps its full retry budget after a timeout", async () => {
  const events: ProviderEngineEvent[] = [];
  const engine = engineWith([hungModule("first"), hungModule("only-left")]);

  const { value } = await runWithFakeTime(
    engine.resolveWithFallback(INPUT, ["first", "only-left"], undefined, (event) =>
      events.push(event),
    ),
  );

  expect(value.result).toBeNull();
  expect(attemptsStarted(events, "first")).toBe(1);
  // Nothing waits behind it, so a retry costs no other provider its chance.
  expect(attemptsStarted(events, "only-left")).toBe(2);
});

test("a direct single-provider resolve still retries a timeout", async () => {
  const events: ProviderEngineEvent[] = [];
  const engine = engineWith([hungModule("solo")]);

  const outcome = runWithFakeTime(
    engine.resolve(INPUT, "solo", undefined, (event) => events.push(event)),
  );

  await expect(outcome).rejects.toMatchObject({ failure: { code: "timeout" } });
  expect(attemptsStarted(events, "solo")).toBe(2);
});

function failingModule(id: string, error: Error): CoreProviderModule {
  return {
    ...instantModule(id),
    async resolve() {
      throw error;
    },
  };
}

test.each([0, 100])(
  "shared DNS failures do not cut off the next backend (hedge %i)",
  async (hedgeDelayMs) => {
    const engine = engineWith(
      [
        failingModule("primary", new Error("getaddrinfo ENOTFOUND cdn.example.test")),
        failingModule("mirror", new Error("getaddrinfo EAI_AGAIN CDN.EXAMPLE.TEST.")),
        instantModule("backup"),
      ],
      { hedgeDelayMs, maxAttempts: 1 },
    );
    const { value } = await runWithFakeTime(
      engine.resolveWithFallback(INPUT, ["primary", "mirror", "backup"]),
    );
    expect(value.providerId).toBe("backup");
  },
);

test("an in-flight response restores hedging without reporting a false halt", async () => {
  const events: ProviderEngineEvent[] = [];
  const slow = Promise.withResolvers<never>();
  const engine = engineWith(
    [
      { ...instantModule("slow"), resolve: () => slow.promise },
      failingModule("offline", new Error("getaddrinfo ENOTFOUND cdn.example.test")),
      hungModule("hung"),
      instantModule("backup"),
    ],
    {
      hedgeDelayMs: 100,
      maxAttempts: 1,
      consecutiveOfflineThreshold: 1,
      maxConcurrentCandidates: 2,
    },
  );
  const pending = engine.resolveWithFallback(
    INPUT,
    ["slow", "offline", "hung", "backup"],
    undefined,
    (event) => events.push(event),
  );
  jest.advanceTimersByTime(100);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(
    events.some(
      (event) => event.type === "provider-attempt-failed" && event.providerId === "offline",
    ),
  ).toBe(true);
  slow.reject(new Error("HTTP 404"));
  const { value, elapsedMs } = await runWithFakeTime(pending);
  expect(value.providerId).toBe("backup");
  expect(elapsedMs).toBeLessThan(ATTEMPT_TIMEOUT_MS);
  expect(events.some((event) => event.type === "provider-fallback-halted")).toBe(false);
});

test("a provider cancelling itself still gives the backup a chance", async () => {
  const engine = engineWith(
    [failingModule("cancel", new ProviderResolveAbortError()), instantModule("backup")],
    { hedgeDelayMs: 100 },
  );
  const { value } = await runWithFakeTime(engine.resolveWithFallback(INPUT, ["cancel", "backup"]));
  expect(value.providerId).toBe("backup");
});

function trickle(id: string): CoreProviderModule {
  const base = instantModule(id);
  return {
    ...base,
    async resolve(input, context) {
      const result = await base.resolve(input, context);
      context.onStreamPace?.(result.streams[0]!.url!, false);
      return result;
    },
  };
}

test("a slow video gives a backup time to win, but remains playable when alone", async () => {
  const engine = engineWith([trickle("slow"), instantModule("quick"), hungModule("dead")], {
    hedgeDelayMs: 100,
    maxAttempts: 1,
    attemptTimeoutMs: 10_000,
  });
  const quick = await runWithFakeTime(engine.resolveWithFallback(INPUT, ["slow", "quick"]));
  expect(quick.value.providerId).toBe("quick");
  const spare = await runWithFakeTime(engine.resolveWithFallback(INPUT, ["slow", "dead"]));
  expect(spare.value.providerId).toBe("slow");
  expect(spare.value.attempts[1]?.aborted).toBe(true);
  expect(spare.elapsedMs).toBeLessThanOrEqual(2_000);
});

test("a slow resolver loses its connection when another provider wins", async () => {
  let closed = false;
  const slow = hungModule("slow");
  const engine = engineWith(
    [
      {
        ...slow,
        resolve(input, context) {
          context.signal?.addEventListener("abort", () => {
            closed = true;
          });
          return slow.resolve(input, context);
        },
      },
      instantModule("quick"),
    ],
    { hedgeDelayMs: 100 },
  );
  const { value, elapsedMs } = await runWithFakeTime(
    engine.resolveWithFallback(INPUT, ["slow", "quick"]),
  );
  expect(value.providerId).toBe("quick");
  expect(elapsedMs).toBeLessThan(ATTEMPT_TIMEOUT_MS);
  expect(closed).toBe(true);
});

test("cancelling while a slow spare waits drops it and closes the other attempt", async () => {
  const cancel = new AbortController();
  const engine = engineWith([trickle("slow"), hungModule("dead")], { hedgeDelayMs: 100 });
  const pending = engine.resolveWithFallback(INPUT, ["slow", "dead"], cancel.signal);
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  jest.advanceTimersByTime(150);
  cancel.abort();
  const { value } = await runWithFakeTime(pending);
  expect(value.result).toBeNull();
  expect(value.attempts.find((a) => a.providerId === "dead")?.aborted).toBe(true);
});

test("quality-first waits for its chosen provider even on an engine booted with hedging", async () => {
  const engine = engineWith([hungModule("first"), instantModule("quick")], { hedgeDelayMs: 100 });
  const { elapsedMs } = await runWithFakeTime(
    engine.resolveWithFallback({ ...INPUT, startupPriority: "quality-first" }, ["first", "quick"]),
  );
  expect(elapsedMs).toBeGreaterThanOrEqual(ATTEMPT_TIMEOUT_MS);
});

test("all providers down leaves no result and no running connections", async () => {
  const closed: string[] = [];
  const ids = ["a", "b", "c", "d"];
  let running = 0;
  let peak = 0;
  const modules = ids.map((id) => {
    const base = hungModule(id);
    return {
      ...base,
      resolve(input, context) {
        peak = Math.max(++running, peak);
        context.signal?.addEventListener("abort", () => {
          closed.push(id);
          running--;
        });
        return base.resolve(input, context);
      },
    } satisfies CoreProviderModule;
  });
  const engine = engineWith(modules, {
    hedgeDelayMs: 100,
    maxConcurrentCandidates: 2,
    extraCandidatesWhenStalled: 1,
    maxAttempts: 1,
  });
  const { value } = await runWithFakeTime(engine.resolveWithFallback(INPUT, ids));
  expect(value.result).toBeNull();
  expect(value.attempts.map((a) => a.failure?.code)).toEqual(ids.map(() => "timeout"));
  expect(closed.toSorted()).toEqual(ids);
  expect(peak).toBe(3);
  expect(running).toBe(0);
});

test.each([
  { presentation: "sub" as const },
  { audioLanguages: ["ja"] },
  { hardSubLanguage: "es" },
])("a quick language mismatch %j cannot beat the requested version", async (mismatch) => {
  const version = (id: string, change?: typeof mismatch): CoreProviderModule => {
    const base = instantModule(id);
    return {
      ...base,
      async resolve(input, context) {
        const result = await base.resolve(input, context);
        return {
          ...result,
          streams: result.streams.map((s) => ({
            ...s,
            presentation: "dub" as const,
            audioLanguages: ["en"],
            hardSubLanguage: "fr",
            ...change,
          })),
        };
      },
    };
  };
  const engine = engineWith([version("wrong", mismatch), version("wanted")], { hedgeDelayMs: 100 });
  const { value } = await runWithFakeTime(
    engine.resolveWithFallback(
      {
        ...INPUT,
        preferredPresentation: "dub",
        preferredAudioLanguage: "en",
        preferredSubtitleLanguage: "fr",
      },
      ["wrong", "wanted"],
    ),
  );
  expect(value.providerId).toBe("wanted");
});

function delayedModule(
  id: string,
  delayMs: number,
  outcome: () => "ok" | "not-found" | "probe-timeout",
): CoreProviderModule {
  const base = instantModule(id);
  return {
    ...base,
    async resolve(input, context) {
      await sleepWithAbort(delayMs, context.signal);
      const kind = outcome();
      const result = await base.resolve(input, context);
      if (kind === "ok") return result;
      return {
        ...result,
        status: "exhausted",
        streams: [],
        selectedStreamId: undefined,
        failures: [
          {
            providerId: id,
            code: "not-found",
            retryable: kind === "probe-timeout",
            at: context.now(),
            message:
              kind === "probe-timeout"
                ? `${id} selected stream is unreachable (stream probe timeout)`
                : `${id} has no match`,
          },
        ],
      };
    },
  };
}

test("slow silent start (A Silent Voice trace): fast non-match does not delay backup and lone retry still wins", async () => {
  // Reproduces the 19.7 s A Silent Voice trace:
  // kaizoku hangs 12 s, anizone has no match at 0.7 s, kickassanime hits a
  // retryable probe timeout at 7.2 s and succeeds on attempt 2 in 5.4 s.
  let kaaAttempts = 0;
  let running = 0;
  let peak = 0;
  const track = (mod: CoreProviderModule): CoreProviderModule => ({
    ...mod,
    resolve(input, context) {
      peak = Math.max(++running, peak);
      return mod.resolve(input, context).finally(() => {
        running--;
      });
    },
  });
  const kaa = () =>
    delayedModule("kickassanime", kaaAttempts === 0 ? 7_200 : 5_400, () =>
      ++kaaAttempts === 1 ? "probe-timeout" : "ok",
    );

  // Full roster with a working 4th source: stalled timer must not reset when
  // anizone returns not-found, so hianime starts at 1.5 s and wins well under 4 s
  // while peak concurrency stays capped at 3.
  const fullEngine = createProviderEngine({
    modules: [
      track(hungModule("kaizoku")),
      track(delayedModule("anizone", 700, () => "not-found")),
      track(kaa()),
      track(delayedModule("hianime", 1_800, () => "ok")),
    ],
    maxAttempts: 2,
    attemptTimeoutMs: 12_000,
    retryDelayMs: 250,
    hedgeDelayMs: 500,
    maxConcurrentCandidates: 2,
    extraCandidatesWhenStalled: 1,
  });
  const fastRun = await runWithFakeTime(
    fullEngine.resolveWithFallback(INPUT, ["kaizoku", "anizone", "kickassanime", "hianime"]),
  );
  expect(fastRun.value.providerId).toBe("hianime");
  expect(fastRun.elapsedMs).toBeLessThan(4_000);
  expect(peak).toBeLessThanOrEqual(3);
  expect(running).toBe(0);

  // 3-source roster (no 4th source): do not cut off sources at 10 s — kickassanime
  // still gets its tail retry and wins instead of losing a good start.
  kaaAttempts = 0;
  const smallEngine = createProviderEngine({
    modules: [hungModule("kaizoku"), delayedModule("anizone", 700, () => "not-found"), kaa()],
    maxAttempts: 2,
    attemptTimeoutMs: 12_000,
    retryDelayMs: 250,
    hedgeDelayMs: 500,
    maxConcurrentCandidates: 2,
    extraCandidatesWhenStalled: 1,
  });
  const retryRun = await runWithFakeTime(
    smallEngine.resolveWithFallback(INPUT, ["kaizoku", "anizone", "kickassanime"]),
  );
  expect(retryRun.value.providerId).toBe("kickassanime");
  expect(kaaAttempts).toBe(2);
});

test("a slow retryable failure yields its slot to untried providers before retrying", async () => {
  const events: ProviderEngineEvent[] = [];
  let kaaAttempts = 0;
  const engine = createProviderEngine({
    modules: [
      hungModule("kaizoku"),
      delayedModule("kickassanime", 400, () => (++kaaAttempts === 1 ? "probe-timeout" : "ok")),
      hungModule("stalled"),
      delayedModule("untried", 200, () => "ok"),
    ],
    maxAttempts: 2,
    attemptTimeoutMs: 12_000,
    retryDelayMs: 50,
    hedgeDelayMs: 100,
    maxConcurrentCandidates: 2,
    extraCandidatesWhenStalled: 1,
  });
  const { value } = await runWithFakeTime(
    engine.resolveWithFallback(
      INPUT,
      ["kaizoku", "kickassanime", "stalled", "untried"],
      undefined,
      (event) => events.push(event),
    ),
  );
  expect(value.providerId).toBe("untried");
  expect(attemptsStarted(events, "kickassanime")).toBe(1);
});

test("a thrown ProviderHttpError(429) keeps its rate-limited code and never retries", async () => {
  const rateLimited = failingModule(
    "throttled",
    new ProviderHttpError({
      providerId: "throttled",
      status: 429,
      code: "rate-limited",
      retryable: true,
      message: "AniLight returned HTTP 429",
    }),
  );
  for (const hedgeDelayMs of [0, 100]) {
    const events: ProviderEngineEvent[] = [];
    const engine = engineWith([rateLimited, instantModule("backup")], { hedgeDelayMs });
    const { value } = await runWithFakeTime(
      engine.resolveWithFallback(INPUT, ["throttled", "backup"], undefined, (event) =>
        events.push(event),
      ),
    );
    expect(value.providerId).toBe("backup");
    expect(attemptsStarted(events, "throttled")).toBe(1);
    expect(value.attempts[0]?.failure?.code).toBe("rate-limited");
  }
  const soloEvents: ProviderEngineEvent[] = [];
  const solo = engineWith([rateLimited]);
  await expect(
    runWithFakeTime(solo.resolve(INPUT, "throttled", undefined, (event) => soloEvents.push(event))),
  ).rejects.toMatchObject({ failure: { code: "rate-limited" } });
  expect(attemptsStarted(soloEvents, "throttled")).toBe(1);
});

test("videoKeepsUp treats chunked segments with unknown length honestly instead of assuming one sample is whole", () => {
  expect(videoKeepsUp(new Headers(), VIDEO_SAMPLE_BYTES, 2_500, 6)).toBe(false);
  expect(videoKeepsUp(new Headers(), VIDEO_SAMPLE_BYTES, 800, 6)).toBe(true);
});

test("a slow playable response after two DNS failures reopens the race for a fast backup", async () => {
  const slow = trickle("slow");
  const engine = engineWith(
    [
      {
        ...slow,
        async resolve(input, context) {
          // sleep-allow: runs on the fake clock below
          await new Promise((resolve) => setTimeout(resolve, 250));
          return slow.resolve(input, context);
        },
      },
      failingModule("offline1", new Error("getaddrinfo ENOTFOUND a.example.test")),
      failingModule("offline2", new Error("getaddrinfo ENOTFOUND b.example.test")),
      instantModule("backup"),
    ],
    { hedgeDelayMs: 100, maxAttempts: 1, maxConcurrentCandidates: 2 },
  );
  const { value } = await runWithFakeTime(
    engine.resolveWithFallback(INPUT, ["slow", "offline1", "offline2", "backup"]),
  );
  expect(value.providerId).toBe("backup");
});

test("an unknown-length segment cannot keep up if the sample alone outlasts the segment", () => {
  expect(videoKeepsUp(new Headers(), VIDEO_SAMPLE_BYTES, 800, 0.5)).toBe(false);
});

test("an unmeasured file at 3 Mbps still loses to a faster backup after shrinking the sample", () => {
  const elapsed = (VIDEO_SAMPLE_BYTES * 8) / 3000;
  expect(videoKeepsUp(new Headers(), VIDEO_SAMPLE_BYTES, elapsed)).toBe(false);
});
