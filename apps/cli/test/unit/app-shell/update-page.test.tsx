import { afterEach, expect, test } from "bun:test";

import { UpdateProgress } from "@/app-shell/stage/update-progress";
import { describeUpdate } from "@/app-shell/workflows/update-workflow";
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
  channel: "binary",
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
