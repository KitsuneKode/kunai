import { describe, expect, test } from "bun:test";

import {
  describeTerminalStatus,
  barsFor,
  followTerminalStatus,
  type TerminalStatus,
} from "@/app-shell/terminal-status";
import type { SessionState } from "@/domain/session/SessionState";

const HIDE = "\x1b]9;4;0;0\x07";
const none = () => [];

function playing(
  playbackStatus: SessionState["playbackStatus"],
): Pick<SessionState, "playbackStatus" | "currentTitle" | "currentEpisode"> {
  return {
    playbackStatus,
    currentTitle: { id: "tmdb:1", type: "series", name: "Severance" },
    currentEpisode: { season: 2, episode: 3 },
  };
}

const at = (positionSeconds: number, durationSeconds?: number) => ({
  positionSeconds,
  durationSeconds,
  updatedAt: 0,
});

describe("what the tab says", () => {
  test("names the episode and how far along it is", () => {
    expect(describeTerminalStatus(playing("playing"), at(600, 2400), none)).toEqual({
      title: "Severance S2 E3",
      bar: { kind: "moving", percent: 25 },
      about: "playback",
    });
    expect(describeTerminalStatus(playing("paused"), at(600, 2400), none).bar).toEqual({
      kind: "paused",
      percent: 25,
    });
  });

  test("is busy while a stream is being found, and says when it failed", () => {
    expect(describeTerminalStatus(playing("loading"), null, none).bar).toEqual({ kind: "busy" });
    expect(describeTerminalStatus(playing("error"), null, none).bar).toEqual({ kind: "error" });
  });

  test("a live stream has no length, so no bar", () => {
    expect(describeTerminalStatus(playing("playing"), at(600), none).bar).toBeNull();
  });

  test("shows the average of the running downloads when nothing plays", () => {
    const idle = { ...playing("idle"), currentTitle: null, currentEpisode: null };
    const jobs = () => [
      { status: "running", progressPercent: 20 },
      { status: "running", progressPercent: 61 },
      { status: "queued", progressPercent: 0 },
    ];
    expect(describeTerminalStatus(idle, null, jobs)).toEqual({
      title: "Kunai",
      bar: { kind: "moving", percent: 41 },
      about: "downloads",
    });
    expect(describeTerminalStatus(idle, null, none).bar).toBeNull();
  });
});

describe("which terminals get a bar", () => {
  test("the ones that draw it in the tab or taskbar get all of them", () => {
    expect(barsFor({ WT_SESSION: "x" })).toBe("all");
    expect(barsFor({ TERM_PROGRAM: "WezTerm" })).toBe("all");
    expect(barsFor({ KONSOLE_VERSION: "260400" })).toBe("all");
  });

  test("the ones that draw it over the player only get downloads", () => {
    expect(barsFor({ KITTY_WINDOW_ID: "1" })).toBe("downloads");
    expect(barsFor({ TERM_PROGRAM: "ghostty" })).toBe("downloads");
  });

  test("an unknown or old one gets nothing", () => {
    expect(barsFor({ KONSOLE_VERSION: "250801" })).toBe("none");
    expect(barsFor({ TERM: "xterm-256color" })).toBe("none");
  });

  test("tmux has to be new enough to pass it on", () => {
    const tmux = { TMUX: "/tmp/x", KITTY_WINDOW_ID: "1", TERM_PROGRAM: "tmux" };
    expect(barsFor({ ...tmux, TERM_PROGRAM_VERSION: "3.6a" })).toBe("none");
    expect(barsFor({ ...tmux, TERM_PROGRAM_VERSION: "3.7" })).toBe("downloads");
  });
});

describe("keeping the tab in step", () => {
  function follow(first: TerminalStatus, bars: ReturnType<typeof barsFor> = "all") {
    let status = first;
    let on = true;
    let clock = 0;
    let tick: (() => void) | null = null;
    let changed: (howMuch: "a lot" | "a little") => void = () => {};
    const written: string[] = [];
    const stop = followTerminalStatus({
      bars,
      enabled: () => on,
      read: () => status,
      write: (data) => written.push(data),
      subscribe: (listener) => {
        changed = listener;
        return () => {};
      },
      now: () => clock,
      startTimer: (run) => {
        tick = run;
        return () => {
          tick = null;
        };
      },
    });
    return {
      written,
      stop,
      ticking: () => tick !== null,
      tick: () => tick?.(),
      become(next: TerminalStatus) {
        status = next;
        changed("a lot");
      },
      wait(ms: number) {
        clock += ms;
      },
      turnOff() {
        on = false;
        changed("a lot");
      },
    };
  }

  const idle: TerminalStatus = { title: "Kunai", bar: null, about: null };
  const film = (percent: number): TerminalStatus => ({
    title: "Dune",
    bar: { kind: "moving", percent },
    about: "playback",
  });

  test("an idle Kunai names the tab once and then sends nothing", () => {
    const tab = follow(idle);
    expect(tab.written).toEqual(["\x1b[22;2t\x1b]2;Kunai\x07"]);
    tab.become(idle);
    expect(tab.written).toHaveLength(1);
    expect(tab.ticking()).toBe(false);
  });

  test("writes a percentage when it changes, and again before the terminal forgets it", () => {
    const tab = follow(film(10));
    tab.written.length = 0;
    tab.tick();
    expect(tab.written).toEqual([]);
    tab.wait(10_000);
    tab.tick();
    expect(tab.written).toEqual(["\x1b]9;4;1;10\x07"]);
  });

  test("clears the bar and stops the timer when playback ends", () => {
    const tab = follow(film(99));
    tab.become(idle);
    expect(tab.written.at(-1)).toBe(HIDE);
    expect(tab.ticking()).toBe(false);
  });

  test("puts the tab back when Kunai closes or the setting is turned off", () => {
    const closed = follow(film(10));
    closed.stop();
    expect(closed.written.slice(-2)).toEqual([HIDE, "\x1b[23;2t"]);

    const off = follow(film(10));
    off.turnOff();
    expect(off.written.slice(-2)).toEqual([HIDE, "\x1b[23;2t"]);
    expect(off.ticking()).toBe(false);
  });

  test("a terminal that gets no bar for playback still gets the name", () => {
    for (const bars of ["none", "downloads"] as const) {
      const tab = follow(film(10), bars);
      expect(tab.written).toEqual(["\x1b[22;2t\x1b]2;Dune\x07"]);
      expect(tab.ticking()).toBe(false);
    }
    const downloading = follow({ ...film(10), title: "Kunai", about: "downloads" }, "downloads");
    expect(downloading.written.at(-1)).toBe("\x1b]9;4;1;10\x07");
  });

  test("a title cannot smuggle in a terminal sequence", () => {
    const tab = follow({ title: "Du\x07\x1b]52;c;aGk=\x07ne", bar: null, about: null });
    expect(tab.written[0]).toBe("\x1b[22;2t\x1b]2;Du ]52;c;aGk= ne\x07");
  });
});
