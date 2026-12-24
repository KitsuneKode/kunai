import { beforeEach, describe, expect, test } from "bun:test";

import type { Logger } from "@/infra/logger/Logger";
import { WorkControlServiceImpl } from "@/infra/work/WorkControlServiceImpl";

const quiet: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  fatal() {},
  child: () => quiet,
};

describe("cancelling a start", () => {
  let control: WorkControlServiceImpl;
  let cancelled: string[];
  const work = () => ({
    id: "resolve",
    label: "Finding a stream",
    cancel: (reason: string) => void cancelled.push(reason),
  });

  beforeEach(() => {
    cancelled = [];
    control = new WorkControlServiceImpl({ logger: quiet, diagnostics: { record() {} } });
  });

  test("with nothing running there is nothing to cancel", () => {
    expect(control.cancelActive("esc")).toBe(false);
    control.setActive(work());
    expect(cancelled).toEqual([]);
  });

  test("a cancel sent before the work exists stops it as soon as it does", () => {
    control.beginLaunch();
    expect(control.cancelActive("esc")).toBe(true);
    control.setActive(work());
    expect(cancelled).toEqual(["esc"]);
  });

  test("the playback step joins a start without forgetting its cancel", () => {
    control.beginLaunch();
    control.cancelActive("esc");
    control.beginLaunch({ join: true });
    control.setActive(work());
    expect(cancelled).toEqual(["esc"]);
  });

  test("an old cancel never reaches the next start", () => {
    control.beginLaunch();
    control.cancelActive("esc");
    control.endLaunch();
    control.beginLaunch();
    control.setActive(work());
    expect(cancelled).toEqual([]);
  });
});
