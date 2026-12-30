import { expect, jest, test } from "bun:test";

import { startSourceRefresh } from "@/app/providers/source-refresh";
import { BackgroundWorkScheduler } from "@/services/background/BackgroundWorkScheduler";

test("source checks repeat after completion, respect offline mode and stop at shutdown", async () => {
  jest.useFakeTimers();
  const scheduler = new BackgroundWorkScheduler();
  let loads = 0;
  const pending = Promise.withResolvers<void>();
  const sixHours = 6 * 60 * 60 * 1000;
  try {
    // SAFETY: offline mode returns after ready() and getRaw(), before the
    // refresh can reach the omitted engine, registry or notification service.
    const container = {
      config: { getRaw: () => ({ offlineMode: true, sourceUpdates: true }) },
      sourceUpdates: {
        ready: async () => {
          loads++;
          if (loads === 2) await pending.promise;
        },
      },
      logger: {
        warn: () => {
          throw new Error("offline refresh tried the network");
        },
      },
    } as unknown as Parameters<typeof startSourceRefresh>[0];
    await startSourceRefresh(container, scheduler.closing);
    expect(loads).toBe(1);
    jest.advanceTimersByTime(sixHours);
    expect(loads).toBe(2);
    jest.advanceTimersByTime(sixHours);
    expect(loads).toBe(2);
    pending.resolve();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    jest.advanceTimersByTime(sixHours);
    expect(loads).toBe(3);
    scheduler.beginShutdown();
    jest.advanceTimersByTime(sixHours);
    expect(loads).toBe(3);
  } finally {
    scheduler.beginShutdown();
    jest.useRealTimers();
  }
});
