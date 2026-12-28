import { afterEach, expect, test } from "bun:test";

import { forceCloseRootContent, getRootContentSession } from "@/app-shell/root-content-state";
import { UpdateProgress } from "@/app-shell/stage/update-progress";
import { describeUpdate, watchUpdate } from "@/app-shell/workflows/update-workflow";
import type { Container } from "@/container";
import { reportInstallStep } from "@/services/update/install-progress";
import React, { act } from "react";

import { render, stripAnsi } from "../../harness/render-capture";

const ESC = "\x1b[27u";

afterEach(() => reportInstallStep(null));

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1)
      await new Promise<void>((resolve) => setImmediate(resolve));
  });

function open() {
  const work = Promise.withResolvers<void>();
  const left: string[] = [];
  const handle = render(
    <UpdateProgress work={() => work.promise} onDone={(how) => left.push(how)} />,
    { columns: 80, rows: 24 },
  );
  return {
    work,
    left,
    frame: () => stripAnsi(handle.lastFrame()),
    press: async (key: string) => {
      act(() => handle.stdin.enqueue([key]));
      await settle();
    },
    [Symbol.dispose]: () => handle.unmount(),
  };
}

test("the page closes itself when the work is done, also when it fails", async () => {
  for (const fails of [false, true]) {
    using page = open();
    expect(page.frame()).toContain("Looking for a new version");
    if (fails) page.work.reject(new Error("no network"));
    else page.work.resolve();
    await settle();
    expect(page.left).toEqual(["finished"]);
  }
});

test("Escape leaves at once, and the work goes on", async () => {
  using page = open();
  await page.press(ESC);
  expect(page.left).toEqual(["left"]);
});

const look = {
  check: { status: "update-available", currentVersion: "0.4.1", latestVersion: "0.5.0" },
  canInstall: true,
  pending: null,
  failure: null,
  troubles: "",
} as const;

test("the page afterwards says what is true: out, ready, or why not", () => {
  expect(describeUpdate(look)).toBe("Kunai 0.5.0 is out. You have 0.4.1.");
  expect(describeUpdate({ ...look, pending: "0.5.0" })).toBe(
    "Kunai 0.5.0 is ready. It starts the next time you open Kunai.",
  );
  expect(describeUpdate({ ...look, failure: "The update did not install: disk full" })).toBe(
    "The update did not install: disk full",
  );
});

test("an install that fails after they left the page is still reported", async () => {
  const notes: string[] = [];
  const stateManager = {
    dispatch: (action) => {
      if (action.type === "SET_PLAYBACK_FEEDBACK" && action.note) notes.push(action.note);
    },
  } as Container["stateManager"];
  const container = { stateManager } as Container;
  const work = Promise.withResolvers<typeof look>();
  const watching = watchUpdate(container, true, () => work.promise);
  const page = render(getRootContentSession()?.element ?? <></>, { columns: 80, rows: 24 });
  await settle();
  forceCloseRootContent("left");
  expect(await watching).toBeNull();
  page.unmount();

  work.reject(new Error("disk full"));
  await settle();
  expect(notes).toEqual(["disk full"]);
});

test("a check that breaks is thrown to whoever opened the page", async () => {
  const watching = watchUpdate({} as Container, false, () => Promise.reject(new Error("no disk")));
  const page = render(getRootContentSession()?.element ?? <></>, { columns: 80, rows: 24 });
  await expect(watching).rejects.toThrow("no disk");
  page.unmount();
});

test("an unknown size still shows bytes and explains what Escape does", async () => {
  using page = open();
  act(() => reportInstallStep({ kind: "downloading", receivedBytes: 3500000, totalBytes: null }));
  await settle();
  expect(page.frame()).toContain("3 MB so far");
  expect(page.frame()).toContain("leave it running");
  expect(page.frame()).not.toContain("%");
});
