import { describe, expect, test } from "bun:test";

import { systemOf } from "../lib/install-here";
import { shortcutFor } from "../lib/shortcuts";

const press = (key: string, over: Partial<Parameters<typeof shortcutFor>[0]> = {}) =>
  shortcutFor({
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    defaultPrevented: false,
    repeat: false,
    typing: false,
    ...over,
  });

describe("site shortcuts", () => {
  test("each key does its own thing", () => {
    expect(press("/")).toEqual({ does: "search" });
    expect(press("?")).toEqual({ does: "help" });
    expect(press("c")).toEqual({ does: "copy" });
    expect(press("3")).toEqual({ does: "kind", kind: "anime" });
    expect(press("5")).toBeNull();
    expect(press("Tab")).toBeNull();
  });

  test("a letter is a letter while typing", () => {
    expect(press("c", { typing: true })).toBeNull();
    expect(press("/", { typing: true })).toBeNull();
  });

  test("the browser and the system keep their own shortcuts", () => {
    for (const held of ["ctrlKey", "metaKey", "altKey"] as const) {
      expect(press("c", { [held]: true })).toBeNull();
    }
  });
});

describe("the install command for this computer", () => {
  test("Windows gets PowerShell and everything else gets the shell script", () => {
    expect(systemOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(systemOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("unix");
    expect(systemOf("Mozilla/5.0 (X11; Linux x86_64)")).toBe("unix");
  });
});
