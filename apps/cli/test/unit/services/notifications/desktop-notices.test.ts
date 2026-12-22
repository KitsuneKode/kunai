import { describe, expect, test } from "bun:test";

import {
  canShowDesktopNotice,
  showDesktopNotice,
  type DesktopNotice,
  type DesktopNoticeRuntime,
} from "@/infra/os/desktop-notice";
import { describeNotices, DesktopNotices } from "@/services/notifications/desktop-notices";
import type { NotificationRecord } from "@kunai/storage";

const record = (kind: string, title: string): NotificationRecord => ({
  id: title,
  dedupKey: `${kind}:${title}`,
  kind,
  title,
  body: "S1 E2 is out",
  createdAt: "2026-05-17T00:00:00.000Z",
  updatedAt: "2026-05-17T00:00:00.000Z",
});

function setup() {
  const shown: DesktopNotice[] = [];
  const state = { enabled: true, running: false };
  const notices = new DesktopNotices({
    enabled: () => state.enabled,
    downloadsRunning: () => state.running,
    show: (notice) => shown.push(notice),
  });
  return { notices, shown, state };
}

describe("desktop notices", () => {
  test("nothing is shown until it is turned on, and turning it on does not replay the past", () => {
    const { notices, shown, state } = setup();
    state.enabled = false;
    notices.add([record("new-episode", "Frieren"), record("download-complete", "Dune")]);
    state.enabled = true;
    notices.add([record("app-update", "Kunai 9 is out")]);
    expect(shown.map((notice) => notice.title)).toEqual(["Kunai 9 is out"]);
  });

  test("a batch is one notice", () => {
    const { notices, shown } = setup();
    notices.add(["A", "B", "C", "D"].map((title) => record("new-episode", title)));
    expect(shown).toEqual([{ title: "4 new episodes", body: "A, B, C and 1 more" }]);
  });

  test("downloads wait for the last of them and are said once", () => {
    const { notices, shown, state } = setup();
    state.running = true;
    notices.add([record("download-complete", "A")]);
    notices.add([record("download-failed", "B")]);
    expect(shown).toEqual([]);
    state.running = false;
    notices.add([record("download-complete", "C")]);
    expect(shown.map((notice) => notice.title)).toEqual(["2 downloads finished", "B"]);
    notices.add([record("download-complete", "D")]);
    expect(shown.at(-1)?.title).toBe("D");
  });

  test("one of a kind speaks for itself", () => {
    expect(describeNotices([record("new-episode", "Frieren")])).toEqual({
      title: "Frieren",
      body: "S1 E2 is out",
    });
  });
});

describe("the desktop itself", () => {
  // A title that would be a command if it were ever pasted into a script.
  const nasty: DesktopNotice = { title: '"; $(touch x) `y` --urgency=critical', body: "$(z)" };

  function runtime(platform: NodeJS.Platform, installed: readonly string[], exit = 0) {
    const ran: { command: string[]; env: Readonly<Record<string, string>> }[] = [];
    const value: DesktopNoticeRuntime = {
      platform,
      which: (command) => (installed.includes(command) ? `/bin/${command}` : null),
      spawn: (command, env) => {
        ran.push({ command, env });
        return { exited: Promise.resolve(exit) };
      },
    };
    return { value, ran };
  }

  test("Linux passes the words as arguments, after the options end", async () => {
    const { value, ran } = runtime("linux", ["notify-send"]);
    expect(await showDesktopNotice(nasty, value)).toBe(true);
    expect(ran[0]?.command).toEqual([
      "/bin/notify-send",
      "--app-name=Kunai",
      "--",
      nasty.title,
      nasty.body,
    ]);
  });

  test("macOS and Windows never put the words in the script", async () => {
    const mac = runtime("darwin", ["osascript"]);
    await showDesktopNotice(nasty, mac.value);
    const command = mac.ran[0]?.command ?? [];
    expect(command.slice(-3)).toEqual(["--", nasty.title, nasty.body]);
    expect(command.slice(0, -2).join("\n")).not.toContain("touch");

    const windows = runtime("win32", ["powershell.exe"]);
    await showDesktopNotice(nasty, windows.value);
    expect(windows.ran[0]?.command.join("\n")).not.toContain("touch");
    expect(windows.ran[0]?.env).toEqual({
      KUNAI_NOTICE_TITLE: nasty.title,
      KUNAI_NOTICE_BODY: nasty.body,
    });
  });

  test("a machine that cannot show one says so instead of pretending", async () => {
    const none = runtime("linux", []);
    expect(canShowDesktopNotice(none.value)).toBe(false);
    expect(await showDesktopNotice(nasty, none.value)).toBe(false);
    expect(none.ran).toEqual([]);
    expect(await showDesktopNotice(nasty, runtime("linux", ["notify-send"], 1).value)).toBe(false);
  });
});
