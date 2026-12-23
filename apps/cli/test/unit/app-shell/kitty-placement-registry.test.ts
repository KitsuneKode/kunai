import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  __testing as registryTesting,
  clearKittyPlacementRegistry,
  getKittyPlacement,
  listKittyPlacementSlots,
  registerKittyPlacement,
  releaseKittyImageId,
  releaseKittySlot,
  setKittyPlacementDeleteFn,
} from "@/app-shell/kitty-placement-registry";

beforeEach(() => {
  registryTesting.reset();
});

afterEach(() => {
  registryTesting.reset();
});

describe("kitty placement registry", () => {
  test("releasing slot A does not delete slot B", () => {
    const deleted: number[] = [];
    setKittyPlacementDeleteFn((id) => {
      deleted.push(id);
    });

    registerKittyPlacement("stage-art", 10);
    registerKittyPlacement("postplay-discovery-1", 15);
    registerKittyPlacement("postplay-discovery-2", 16);
    registerKittyPlacement("postplay-discovery-0", 20);

    releaseKittySlot("stage-art");

    expect(deleted).toEqual([10]);
    expect(getKittyPlacement("stage-art")).toBeUndefined();
    expect(getKittyPlacement("postplay-discovery-1")).toBe(15);
    expect(getKittyPlacement("postplay-discovery-2")).toBe(16);
    expect(getKittyPlacement("postplay-discovery-0")).toBe(20);
    expect(listKittyPlacementSlots()).toEqual([
      "postplay-discovery-1",
      "postplay-discovery-2",
      "postplay-discovery-0",
    ]);
  });

  test("registering a new imageId for a slot deletes the previous one", () => {
    const deleted: number[] = [];
    setKittyPlacementDeleteFn((id) => {
      deleted.push(id);
    });

    registerKittyPlacement("browse-preview", 1);
    registerKittyPlacement("browse-preview", 2);

    expect(deleted).toEqual([1]);
    expect(getKittyPlacement("browse-preview")).toBe(2);
  });

  /**
   * The download manager rail is a sibling of the browse preview, not a
   * replacement for it. Replacing or releasing one slot must never evict the
   * other, or navigating between surfaces orphans a live on-screen image.
   */
  test("the download-manager rail owns a slot independent of browse-preview", () => {
    const deleted: number[] = [];
    setKittyPlacementDeleteFn((id) => {
      deleted.push(id);
    });

    registerKittyPlacement("browse-preview", 11);
    registerKittyPlacement("overlay-picker", 12);
    expect(deleted).toEqual([]);

    registerKittyPlacement("overlay-picker", 13);
    expect(deleted).toEqual([12]);
    expect(getKittyPlacement("browse-preview")).toBe(11);

    releaseKittyImageId(13);
    expect(getKittyPlacement("overlay-picker")).toBeUndefined();
    expect(getKittyPlacement("browse-preview")).toBe(11);
  });

  test("releaseKittyImageId clears the owning slot", () => {
    const deleted: number[] = [];
    setKittyPlacementDeleteFn((id) => {
      deleted.push(id);
    });

    registerKittyPlacement("overlay-picker", 42);
    releaseKittyImageId(42);

    expect(deleted).toEqual([42]);
    expect(getKittyPlacement("overlay-picker")).toBeUndefined();
  });

  test("clearKittyPlacementRegistry drops bookkeeping without calling delete", () => {
    const deleted: number[] = [];
    setKittyPlacementDeleteFn((id) => {
      deleted.push(id);
    });

    registerKittyPlacement("stage-art", 7);
    clearKittyPlacementRegistry();

    expect(deleted).toEqual([]);
    expect(listKittyPlacementSlots()).toEqual([]);
  });
});
