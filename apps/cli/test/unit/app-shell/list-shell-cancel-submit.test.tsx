import { describe, expect, spyOn, test } from "bun:test";

import { ListShell } from "@/app-shell/pickers/list-shell";
import React, { act } from "react";

import { render } from "../../harness/render-capture";

type ScheduledTimer = {
  delay: number;
  fired: boolean;
  cancelled: boolean;
  callback: () => void;
  handle: ReturnType<typeof setTimeout>;
};

function installFakeTimers() {
  const scheduled: ScheduledTimer[] = [];
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;

  // SAFETY: setTimeout's overloads cannot be written as one arrow; this one takes every call shape.
  const setSpy = spyOn(globalThis, "setTimeout").mockImplementation(
    Object.assign(
      (callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
        // A real handle, cleared at once: identity is all the fake needs from it.
        const handle = origSetTimeout(() => {}, 0);
        origClearTimeout(handle);
        const entry: ScheduledTimer = {
          delay: Number(delay ?? 0),
          fired: false,
          cancelled: false,
          callback: () => callback(...args),
          handle,
        };
        scheduled.push(entry);
        return entry.handle;
      },
      { __promisify__: origSetTimeout.__promisify__ },
    ) as typeof setTimeout,
  );
  const clearSpy = spyOn(globalThis, "clearTimeout").mockImplementation((handle) => {
    const entry = scheduled.find((item) => item.handle === handle);
    if (entry) entry.cancelled = true;
  });

  return {
    scheduled,
    flushAll(delayFilter?: number) {
      for (const entry of scheduled.slice()) {
        if (entry.fired || entry.cancelled) continue;
        if (delayFilter !== undefined && entry.delay !== delayFilter) continue;
        entry.fired = true;
        act(() => entry.callback());
      }
    },
    restore() {
      setSpy.mockRestore();
      clearSpy.mockRestore();
    },
  };
}

function pressEscapeAndFlush(
  handle: ReturnType<typeof render>,
  timers: ReturnType<typeof installFakeTimers>,
) {
  const before = timers.scheduled.length;
  handle.stdin.enqueue("\u001b");
  for (const entry of timers.scheduled.slice(before)) {
    if (entry.delay !== 150 && !entry.fired && !entry.cancelled) {
      entry.fired = true;
      act(() => entry.callback());
    }
  }
}

describe("ListShell delayed submit cancellation", () => {
  test("Escape right after Enter cancels the pending submit", () => {
    const timers = installFakeTimers();
    const submitted: string[] = [];
    let cancelled = 0;
    const handle = render(
      <ListShell
        title="Pick one"
        subtitle="Choose"
        options={[
          { label: "Alpha", value: "alpha" },
          { label: "Beta", value: "beta" },
        ]}
        filter="never"
        onSubmit={(value) => submitted.push(value)}
        onCancel={() => {
          cancelled += 1;
        }}
      />,
      { columns: 100, rows: 30 },
    );
    try {
      const before = timers.scheduled.length;
      act(() => handle.stdin.enqueue("\r"));
      expect(timers.scheduled.slice(before).some((t) => t.delay === 150)).toBe(true);
      pressEscapeAndFlush(handle, timers);
      timers.flushAll(150);

      expect(cancelled).toBe(1);
      expect(submitted).toEqual([]);
    } finally {
      handle.unmount();
      timers.restore();
    }
  });

  test("unmounting right after a shortcut submit cancels the pending submit", () => {
    const timers = installFakeTimers();
    const submitted: string[] = [];
    const handle = render(
      <ListShell
        title="Pick one"
        subtitle="Choose"
        options={[
          { label: "Alpha", value: "alpha" },
          { label: "Beta", value: "beta" },
        ]}
        filter="never"
        onSubmit={(value) => submitted.push(value)}
        onCancel={() => {}}
      />,
      { columns: 100, rows: 30 },
    );
    try {
      const before = timers.scheduled.length;
      act(() => handle.stdin.enqueue("1"));
      expect(timers.scheduled.slice(before).some((t) => t.delay === 150)).toBe(true);
      handle.unmount();
      timers.flushAll(150);

      expect(submitted).toEqual([]);
    } finally {
      timers.restore();
    }
  });

  test("unmounting right after destructive confirm cancels the pending submit", () => {
    const timers = installFakeTimers();
    const submitted: string[] = [];
    const handle = render(
      <ListShell
        title="Manage"
        subtitle="Choose"
        options={[
          {
            id: "delete",
            label: "Delete",
            value: "delete",
            destructive: true,
            confirmVerb: "delete",
          },
        ]}
        filter="never"
        onSubmit={(value) => submitted.push(value)}
        onCancel={() => {}}
      />,
      { columns: 100, rows: 30 },
    );
    try {
      act(() => handle.stdin.enqueue("\r")); // arm confirmation
      const before = timers.scheduled.length;
      act(() => handle.stdin.enqueue("y")); // confirm destructive option
      expect(timers.scheduled.slice(before).some((t) => t.delay === 150)).toBe(true);
      handle.unmount();
      timers.flushAll(150);

      expect(submitted).toEqual([]);
    } finally {
      timers.restore();
    }
  });
});
