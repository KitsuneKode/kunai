import { describe, expect, spyOn, test } from "bun:test";

import type { FailureView } from "@/app-shell/playback-failure-view";
import { ErrorShell } from "@/app-shell/root-status-shells";
import React from "react";

import { CAPTURE_WIDTHS, captureFrame, render } from "../../harness/render-capture";
import { renderWithPointer } from "../../support/pointer-render";
import { renderedWidth } from "../../support/rendered-width";

const view: FailureView = {
  headline: "No source has this right now",
  actions: ["source", "retry", "back"],
};

function props(hits: string[] = []) {
  return {
    title: "Frieren",
    view,
    details: ["AllManga: timed out"],
    onResolve: () => void hits.push("back"),
    onRetry: () => void hits.push("retry"),
    onProviders: () => void hits.push("source"),
  };
}

const RIGHT = "\x1b[C";

describe("ErrorShell", () => {
  test("one headline and its buttons; what was tried only when asked", () => {
    const handle = render(<ErrorShell {...props()} />, { columns: CAPTURE_WIDTHS.medium });
    try {
      expect(handle.lastFrame()).toContain("No source has this right now");
      expect(handle.lastFrame()).toContain("Enter  Another source");
      expect(handle.lastFrame()).not.toContain("timed out");
      handle.stdin.enqueue("d");
      expect(handle.lastFrame()).toContain("AllManga: timed out");
      handle.stdin.enqueue("d");
      expect(handle.lastFrame()).not.toContain("timed out");
    } finally {
      handle.unmount();
    }
  });

  test.each([
    [["\r"], ["source"]],
    [[RIGHT, "\r"], ["retry"]],
    [[RIGHT, RIGHT, "\r"], ["back"]],
    [["\t", "\r"], ["retry"]],
    [["r"], ["retry"]],
    [["p"], ["source"]],
  ])("%j runs %j", (keys, expected) => {
    const hits: string[] = [];
    const handle = render(<ErrorShell {...props(hits)} />, { columns: CAPTURE_WIDTHS.medium });
    try {
      for (const key of keys) handle.stdin.enqueue(key);
      expect(hits).toEqual(expected);
    } finally {
      handle.unmount();
    }
  });

  test("a button is a button", () => {
    const hits: string[] = [];
    const page = renderWithPointer(<ErrorShell {...props(hits)} />);
    try {
      page.click("failure:action:1");
      expect(hits).toEqual(["retry"]);
    } finally {
      page.unmount();
    }
  });

  test("the command that fixes this machine is on screen", () => {
    const frame = captureFrame(
      <ErrorShell
        {...props()}
        view={{
          headline: "mpv is not installed",
          line: "Install it, then try again.",
          command: "sudo pacman -S mpv",
          actions: ["retry", "back"],
        }}
      />,
      { columns: CAPTURE_WIDTHS.medium },
    );
    expect(frame).toContain("sudo pacman -S mpv");
    expect(frame).toContain("Try again");
  });

  test("it stays still: no timers", () => {
    const intervals = spyOn(globalThis, "setInterval");
    const handle = render(<ErrorShell {...props()} />);
    try {
      expect(intervals.mock.calls).toHaveLength(0);
    } finally {
      handle.unmount();
      intervals.mockRestore();
    }
  });

  test("fits every canonical width, wide glyphs included", () => {
    for (const columns of Object.values(CAPTURE_WIDTHS)) {
      const frame = captureFrame(
        <ErrorShell
          {...props()}
          title="ストリーム解決プロバイダーの直接接続を試行しています"
          view={{ ...view, line: `タイムアウトしました ${"long words ".repeat(20)}` }}
        />,
        { columns },
      );
      expect(frame).toContain("No source has");
      for (const line of frame.split("\n")) {
        expect(renderedWidth(line)).toBeLessThanOrEqual(columns);
      }
    }
  });
});
