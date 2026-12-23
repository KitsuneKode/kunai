import { afterEach, describe, expect, test } from "bun:test";

import { suppressPosterWhileNavigating } from "@/app-shell/poster-types";
import { __testing as overlayTesting, SixelOverlayManager } from "@/app-shell/sixel-overlay";

const originalIsWindows = overlayTesting.runtime.isWindows;
const originalWrite = overlayTesting.runtime.write;
const originalSettleConPty = overlayTesting.runtime.settleConPty;

afterEach(() => {
  overlayTesting.runtime.isWindows = originalIsWindows;
  overlayTesting.runtime.write = originalWrite;
  overlayTesting.runtime.settleConPty = originalSettleConPty;
});

describe("sixel overlay placement", () => {
  test("suppresses sixel while navigating but leaves Kitty placement-owned", () => {
    expect(
      suppressPosterWhileNavigating({
        kind: "sixel",
        sixel: "pixels",
        rows: 4,
        cols: 8,
        overlayId: "browse-preview",
      }),
    ).toBe(true);
    expect(
      suppressPosterWhileNavigating({
        kind: "kitty",
        placeholder: "placeholder",
        rows: 4,
        cols: 8,
        imageId: 1,
      }),
    ).toBe(false);
  });

  test("converts Ink's zero-based rectangle to an ANSI absolute move", () => {
    expect(overlayTesting.moveTo({ x: 17, y: 8 })).toBe("\x1b[9;18H");
  });

  test("recognises only an identical rectangle as reusable", () => {
    const rect = { x: 1, y: 2, width: 3, height: 4 };
    expect(overlayTesting.sameRect(rect, { ...rect })).toBe(true);
    expect(overlayTesting.sameRect(rect, { ...rect, y: 3 })).toBe(false);
  });

  test("does not repaint an unchanged registration", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    const overlay = { rect: { x: 1, y: 2, width: 3, height: 4 }, sixel: "pixels" };

    manager.register("preview", overlay);
    await nextTurn();
    manager.register("preview", overlay);
    await nextTurn();

    expect(writes).toHaveLength(1);
  });

  test("repaints a collision-sensitive overlay after an Ink frame", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    const overlay = { rect: { x: 1, y: 2, width: 3, height: 4 }, sixel: "pixels" };

    manager.register("stage-art", overlay);
    await nextTurn();
    manager.afterInkRender();
    await nextTurn();

    expect(writes).toHaveLength(2);
  });

  test("does not repaint a high-frequency overlay after unrelated Ink frames", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    const overlay = {
      rect: { x: 1, y: 2, width: 3, height: 4 },
      sixel: "pixels",
      repaintAfterInkRender: false,
    };

    manager.register("stage-art", overlay);
    await nextTurn();
    manager.afterInkRender();
    await nextTurn();

    expect(writes).toHaveLength(1);
  });

  test("repaints an unchanged slot when its owning Ink pane commits", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    const overlay = { rect: { x: 1, y: 2, width: 3, height: 4 }, sixel: "pixels" };

    manager.commit("stage-art", overlay);
    await nextTurn();
    writes.length = 0;
    manager.commit("stage-art", overlay);
    await nextTurn();

    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain("pixels");
    expect(writes[0]).not.toContain("   ");
  });

  test("clears a changed image before repainting the same slot without releasing the cursor", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    const rect = { x: 1, y: 2, width: 3, height: 2 };

    manager.register("preview", { rect, sixel: "old-pixels" });
    await nextTurn();
    writes.length = 0;
    manager.register("preview", { rect, sixel: "new-pixels" });
    await nextTurn();

    expect(writes).toHaveLength(1);
    expect(writes[0]).not.toContain("old-pixels");
    expect(writes[0]).toContain("   ");
    expect(writes[0]).toContain("\x1b[4;2H");
    expect(writes[0]).toContain("new-pixels");
  });

  test("follows a pane that a sibling moved", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    let y = 8;
    const measure = () => ({ x: 4, y, width: 20, height: 2 });
    manager.register("title", { rect: measure(), sixel: "BIG", measure });
    await nextTurn();
    writes.length = 0;
    y = 3;
    manager.afterInkRender();
    await nextTurn();
    expect(writes.join("")).toContain("\x1b[4;5HBIG");
  });

  test("draws a Kitty picture's successor before deleting it", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    const picture = (imageId: number) => ({
      rect: { x: 0, y: 0, width: 80, height: 24 },
      sixel: `place-${imageId};`,
      kitty: { imageId, transmission: `upload-${imageId};` },
    });
    manager.register("backdrop", picture(7));
    await nextTurn();
    writes.length = 0;
    manager.register("backdrop", picture(8));
    await nextTurn();

    const output = writes.join("");
    const removed = output.indexOf("i=7");
    expect(output.indexOf("place-8")).toBeGreaterThanOrEqual(0);
    expect(removed).toBeGreaterThan(output.indexOf("place-8"));
  });

  test("a kept picture moves without a gap and is never freed", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    const backdrop = (imageId: number, width: number) => ({
      rect: { x: 0, y: 0, width, height: 24 },
      sixel: `place-${imageId}-${width};`,
      kitty: { imageId, transmission: "", kept: true },
    });
    manager.register("backdrop", backdrop(7, 80));
    await nextTurn();
    writes.length = 0;

    manager.register("backdrop", backdrop(7, 60));
    await nextTurn();
    expect(writes.join("")).toContain("place-7-60;");
    expect(writes.join("")).not.toContain("a=d");

    manager.register("backdrop", backdrop(8, 60));
    await nextTurn();
    manager.unregister("backdrop");
    await nextTurn();
    manager.register("backdrop", backdrop(7, 60));
    await nextTurn();
    manager.discard();
    const output = writes.join("");
    expect(output.split("a=d,d=i,i=7")).toHaveLength(3);
    expect(output).toContain("a=d,d=i,i=8");
    expect(output).not.toContain("d=I");
  });

  test("does not erase through the Ink frame that removed an overlay", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    manager.register("preview", {
      rect: { x: 1, y: 2, width: 3, height: 4 },
      sixel: "pixels",
    });
    await nextTurn();
    writes.length = 0;

    manager.unregister("preview");
    await nextTurn();

    expect(writes).toHaveLength(0);
  });

  test("settles the ConPTY cursor without yielding between move and pixels", async () => {
    const writes: string[] = [];
    let settleCalls = 0;
    overlayTesting.runtime.isWindows = () => true;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    overlayTesting.runtime.settleConPty = () => {
      settleCalls++;
    };
    const manager = new SixelOverlayManager();
    manager.register("preview", { rect: { x: 1, y: 2, width: 3, height: 4 }, sixel: "pixels" });

    await nextTurn();

    expect(settleCalls).toBe(1);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toContain("pixels");
  });

  test("a stale mount cannot unregister a survivor under a shared slot id", async () => {
    const writes: string[] = [];
    overlayTesting.runtime.isWindows = () => false;
    overlayTesting.runtime.write = (text) => {
      writes.push(text);
    };
    const manager = new SixelOverlayManager();
    const rect = { x: 1, y: 2, width: 3, height: 4 };

    // Loading rail and post-play mount the same slotted id in turn.
    manager.register("stage-art", { rect, sixel: "pixels", owner: "mount-1" });
    await nextTurn();
    manager.register("stage-art", { rect, sixel: "pixels", owner: "mount-2" });
    await nextTurn();
    writes.length = 0;

    // The first mount unmounts: the survivor's registration must stand, so
    // the next Ink frame still repaints it instead of going dark.
    manager.unregister("stage-art", "mount-1");
    manager.afterInkRender();
    await nextTurn();

    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain("pixels");

    // The owner itself can still release.
    manager.unregister("stage-art", "mount-2");
    await nextTurn();
    writes.length = 0;
    manager.afterInkRender();
    await nextTurn();
    expect(writes).toHaveLength(0);
  });
});

function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
