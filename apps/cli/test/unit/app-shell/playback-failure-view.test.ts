import { describe, expect, test } from "bun:test";

import {
  buildFailureView,
  failureDetailLines,
  type FailureViewInput,
} from "@/app-shell/playback-failure-view";
import {
  buildPlayerFailureProblem,
  buildProviderResolveProblem,
  type PlaybackProblem,
} from "@/domain/playback/playback-problem";

function problem(cause: string): PlaybackProblem {
  return {
    stage: "provider-resolve",
    severity: "blocking",
    cause,
    userMessage: cause,
    recommendedAction: "diagnostics",
    secondaryActions: [],
  };
}

const ALL = { retry: true, source: true, tracks: true };
const view = (cause: string, more: Partial<FailureViewInput> = {}) =>
  buildFailureView({ problem: problem(cause), source: "AllManga", can: ALL, ...more });

describe("the failed screen", () => {
  test("a source that has nothing leads with another source", () => {
    expect(view("no-stream")).toEqual({
      headline: "No stream found",
      actions: ["source", "retry", "tracks", "back"],
    });
  });

  test("only claims no source has it when more than one was asked", () => {
    expect(view("no-stream", { asked: ["VidLink"] }).headline).toBe("No stream found on VidLink");
    const many = view("no-stream", { asked: ["VidLink", "Movy", "Cineruv"] });
    expect(many.headline).toBe("No stream found");
    expect(many.line).toBe("Asked VidLink, Movy and Cineruv.");
  });

  test("a stream that stopped leads with trying again", () => {
    for (const failure of ["expired-stream", "player-exited", "seek-stuck"] as const) {
      const said = buildFailureView({ problem: buildPlayerFailureProblem(failure), can: ALL });
      expect(said.headline).toBe("The stream stopped");
      expect(said.actions[0]).toBe("retry");
    }
  });

  test("a missing connection is not answered with another source", () => {
    const offline = buildFailureView({
      problem: buildProviderResolveProblem({
        attempts: [{ failure: { message: "getaddrinfo ENOTFOUND api.example.test" } }],
      }),
      can: ALL,
    });
    expect(offline.headline).toBe("You're offline");
    expect(offline.actions).toEqual(["retry", "back"]);
  });

  test("a missing player gives this machine's command and nothing that cannot help", () => {
    const commands = { player: "sudo pacman -S mpv" };
    expect(view("mpv-missing", { commands })).toEqual({
      headline: "mpv is not installed",
      line: "Kunai plays video with it. Install it, then try again.",
      command: "sudo pacman -S mpv",
      actions: ["retry", "back"],
    });
    expect(view("vlc-missing", { commands }).headline).toBe("VLC is not installed");
    expect(view("mpv-missing").command).toBeUndefined();
  });

  test("a browser challenge names the fix only where it would change something", () => {
    const commands = { curlImpersonate: "sudo pacman -S curl-impersonate" };
    expect(view("provider-access", { commands, curlImpersonates: false }).command).toBe(
      "sudo pacman -S curl-impersonate",
    );
    expect(view("provider-access", { commands, curlImpersonates: true }).command).toBeUndefined();
  });

  test("only actions this failure can run are offered, and back is always one", () => {
    const can = { retry: false, source: false, tracks: false };
    expect(view("no-stream", { can }).actions).toEqual(["back"]);
  });

  test("offers Add a source on no-stream when available, and not on unrelated failures", () => {
    const withAdd = view("no-stream", { can: { ...ALL, "add-source": true } });
    expect(withAdd.actions).toEqual(["source", "add-source", "retry", "tracks", "back"]);

    const offline = buildFailureView({
      problem: buildProviderResolveProblem({
        attempts: [{ failure: { message: "getaddrinfo ENOTFOUND api.example.test" } }],
      }),
      can: { ...ALL, "add-source": true },
    });
    expect(offline.actions).toEqual(["retry", "back"]);
  });

  test("offers report-issue and export-diagnostics with a plain hint on source/stream failures, not local ones", () => {
    const can = { ...ALL, "report-issue": true, "export-diagnostics": true };
    const noStream = view("no-stream", { can });
    expect(noStream.actions).toEqual([
      "source",
      "retry",
      "tracks",
      "report-issue",
      "export-diagnostics",
      "back",
    ]);
    expect(noStream.hint).toContain("/report-issue");
    expect(noStream.hint).toContain("/export-diagnostics");

    const stopped = buildFailureView({
      problem: buildPlayerFailureProblem("player-exited"),
      can,
    });
    expect(stopped.actions).toContain("report-issue");
    expect(stopped.actions).toContain("export-diagnostics");
    expect(stopped.hint).toContain("/report-issue");

    const offline = buildFailureView({
      problem: buildProviderResolveProblem({
        attempts: [{ failure: { message: "getaddrinfo ENOTFOUND api.example.test" } }],
      }),
      can,
    });
    expect(offline.actions).toEqual(["retry", "back"]);
    expect(offline.hint).toBeUndefined();

    const missingMpv = view("mpv-missing", { can });
    expect(missingMpv.actions).toEqual(["retry", "back"]);
    expect(missingMpv.hint).toBeUndefined();
  });

  test("an unknown failure says what was reported, without terminal escapes", () => {
    const said = buildFailureView({ problem: null, message: "\u001b[31mboom\u001b[0m", can: ALL });
    expect(said.headline).toBe("It did not start");
    expect(said.line).toBe("boom");
  });
});

test("details list what was tried once, then the reason", () => {
  expect(
    failureDetailLines({
      message: "\u001b[2JNo stream",
      waterfall: {
        title: "What Kunai tried",
        truncated: true,
        rows: [
          { label: "AllManga", detail: "timed out", status: "failed" },
          { label: "Miruro", detail: null, status: "failed" },
        ],
      },
      debugExcerpt: { message: "No stream", topFrame: "at resolve (a.ts:1:1)" },
    }),
  ).toEqual([
    "AllManga: timed out",
    "Miruro",
    "More in /diagnostics",
    "No stream",
    "at resolve (a.ts:1:1)",
  ]);
});
