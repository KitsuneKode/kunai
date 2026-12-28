import { describe, expect, it } from "bun:test";

import { advertisedKeys, bootSurface, keyRow } from "./frame-match";

describe("interactive boot readiness", () => {
  it("names the list that opened, with or without a fact beside its name", () => {
    const foot = "\n     Tab next list   / commands   Esc close";
    expect(bootSurface(`     Downloads\n\n     Nothing downloaded yet${foot}`)).toBe("Downloads");
    expect(bootSurface(`     Up Next          3 waiting\n\n     Dune${foot}`)).toBe("Up Next");
    expect(bootSurface(`     Dune\n\n     Downloads later${foot}`)).toBeNull();
  });

  it("finds Queue and its controls in both the compact sheet and full page", () => {
    const footer = "Enter play   Del remove   Ctrl+E expand   Esc close";
    const sheet = [
      "  ╭────────╮",
      "  │ Queue   Type to find   1 waiting │",
      "  │ ▌ Smoke Movie │",
      "  │ " + footer + " │",
      "  ╰────────╯",
    ].join("\n");
    expect(bootSurface(sheet)).toBe("Queue");
    expect(keyRow(sheet)).toBe(footer);
    expect(advertisedKeys(sheet)).toEqual(["Ctrl+E", "Del", "Enter", "Esc"]);
    expect(bootSurface("   Queue    1 waiting\n   ▌ Smoke Movie\n   " + footer)).toBe("Queue");
    expect(bootSurface("   Queue a film\n   " + footer)).toBeNull();
  });

  it("accepts the active search surface after typing", () => {
    expect(bootSurface("Search title\n[enter] search\nSearch")).toBe("Search");
  });

  it("accepts a fresh wizard with visible input hints", () => {
    expect(bootSurface("Kunai · welcome  setup 1⁄7\n[enter] continue\nSetup")).toBe("Setup");
  });

  it("rejects brand-only startup output and unrecognized screens", () => {
    expect(bootSurface("Kunai\nloading…")).toBeNull();
    expect(bootSurface("Kunai\n[debug] fatal exception")).toBeNull();
    expect(bootSurface("Downloads")).toBeNull();
  });
});
