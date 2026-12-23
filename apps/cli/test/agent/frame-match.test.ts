import { describe, expect, it } from "bun:test";

import { bootSurface } from "./frame-match";

describe("interactive boot readiness", () => {
  it("names the list that opened, with or without a fact beside its name", () => {
    const foot = "\n     Tab next list   / commands   Esc close";
    expect(bootSurface(`     Downloads\n\n     Nothing downloaded yet${foot}`)).toBe("Downloads");
    expect(bootSurface(`     Up Next          3 waiting\n\n     Dune${foot}`)).toBe("Up Next");
    expect(bootSurface(`     Dune\n\n     Downloads later${foot}`)).toBeNull();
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
