import { describe, expect, test } from "bun:test";

import { getShellViewportPolicy } from "@/app-shell/layout-policy";

describe("getShellViewportPolicy", () => {
  test("marks picker viewports below minimum size as too small", () => {
    const policy = getShellViewportPolicy("picker", 39, 15);

    expect(policy.columns).toBe(39);
    expect(policy.rows).toBe(15);
    expect(policy.tooSmall).toBe(true);
    expect(policy.minColumns).toBe(40);
    expect(policy.minRows).toBe(16);
  });

  test("marks browse viewports below minimum size as too small", () => {
    const policy = getShellViewportPolicy("browse", 39, 15);

    expect(policy.columns).toBe(39);
    expect(policy.rows).toBe(15);
    expect(policy.tooSmall).toBe(true);
    expect(policy.minColumns).toBe(40);
    expect(policy.minRows).toBe(16);
  });

  test("marks playback viewports below minimum size as too small", () => {
    const policy = getShellViewportPolicy("playback", 39, 15);

    expect(policy.columns).toBe(39);
    expect(policy.rows).toBe(15);
    expect(policy.tooSmall).toBe(true);
    expect(policy.minColumns).toBe(40);
    expect(policy.minRows).toBe(16);
  });

  test("medium browse breakpoint: 80–119 cols", () => {
    expect(getShellViewportPolicy("browse", 80, 30).breakpoint).toBe("medium");
    expect(getShellViewportPolicy("browse", 79, 30).breakpoint).toBe("narrow");
    expect(getShellViewportPolicy("browse", 120, 30).breakpoint).toBe("wide");
  });

  test("keeps playback policy separate from browse wide layout rules", () => {
    const policy = getShellViewportPolicy("playback", 160, 30);
    expect(policy.tooSmall).toBe(false);
  });

  test("narrow breakpoint: 40–79 cols, rows >= 16", () => {
    const p = getShellViewportPolicy("browse", 60, 24);
    expect(p.breakpoint).toBe("narrow");
    expect(p.tooSmall).toBe(false);
  });

  // Neon features review #7: portrait phones (40–55 cols) hit a full-screen
  // blocker that dropped all input. They get the single-column track instead.
  test("a portrait phone terminal is narrow, not blocked", () => {
    const p = getShellViewportPolicy("browse", 44, 24);
    expect(p.breakpoint).toBe("narrow");
    expect(p.tooSmall).toBe(false);
  });

  test("medium breakpoint: 80–119 cols", () => {
    const p = getShellViewportPolicy("browse", 80, 24);
    expect(p.breakpoint).toBe("medium");
  });

  test("wide breakpoint: 120+ cols", () => {
    const p = getShellViewportPolicy("browse", 120, 24);
    expect(p.breakpoint).toBe("wide");
  });

  test("blocked: < 40 cols", () => {
    const p = getShellViewportPolicy("browse", 39, 24);
    expect(p.breakpoint).toBe("blocked");
    expect(p.tooSmall).toBe(true);
  });

  test("blocked: < 16 rows", () => {
    const p = getShellViewportPolicy("browse", 80, 15);
    expect(p.breakpoint).toBe("blocked");
    expect(p.tooSmall).toBe(true);
  });

  test("zen collapses to a single column at any width (no companion)", () => {
    const wide = getShellViewportPolicy("browse", 160, 40, { zen: true });
    expect(wide.zen).toBe(true);
    expect(wide.breakpoint).toBe("narrow");
    // Still usable: not flagged too-small purely because of zen.
    expect(wide.tooSmall).toBe(false);
  });

  test("zen defaults to off and does not change normal wide layout", () => {
    const normal = getShellViewportPolicy("browse", 160, 40);
    expect(normal.zen).toBe(false);
  });

  test("zen never overrides the blocked breakpoint on a too-small terminal", () => {
    const blocked = getShellViewportPolicy("browse", 39, 15, { zen: true });
    expect(blocked.breakpoint).toBe("blocked");
    expect(blocked.tooSmall).toBe(true);
  });

  test("forceCompact blocks large terminals (legacy minimalMode bug — browse no longer passes this)", () => {
    const blocked = getShellViewportPolicy("browse", 120, 40, { forceCompact: true });
    expect(blocked.breakpoint).toBe("blocked");
    expect(blocked.tooSmall).toBe(true);

    const normal = getShellViewportPolicy("browse", 120, 40);
    expect(normal.breakpoint).toBe("wide");
    expect(normal.tooSmall).toBe(false);
  });
});
