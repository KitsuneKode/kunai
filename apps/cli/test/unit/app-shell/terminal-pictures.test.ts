import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import {
  __testing,
  freePictures,
  heldPicture,
  holdPicture,
  MAX_HELD_BYTES,
  onPicturesLost,
  resendPictures,
  showPicture,
} from "@/app-shell/terminal-pictures";

let output: ReturnType<typeof spyOn<typeof process.stdout, "write">>;
let deleted: number[] = [];

beforeEach(() => {
  deleted = [];
  output = spyOn(process.stdout, "write").mockImplementation((chunk) => {
    for (const [, id] of String(chunk).matchAll(/a=d,d=I,i=(\d+)/gu)) deleted.push(Number(id));
    return true;
  });
});

afterEach(() => {
  freePictures();
  output.mockRestore();
});

/** A third of all the room there is. */
const big = (imageId: number) => ({ imageId, bytes: Math.floor(MAX_HELD_BYTES / 3) });

describe("pictures the terminal holds", () => {
  test("the one not used for longest goes when a new one needs the room", () => {
    holdPicture("a", big(1));
    holdPicture("b", big(2));
    holdPicture("c", big(3));
    expect(heldPicture("a")?.imageId).toBe(1);
    holdPicture("d", big(4));
    expect(deleted).toEqual([2]);
    expect(__testing.bytes()).toBeLessThanOrEqual(MAX_HELD_BYTES);
  });

  test("one that is on screen stays until the last place showing it goes", () => {
    holdPicture("a", big(1));
    const backdrop = showPicture(1);
    const poster = showPicture(1);
    holdPicture("b", big(2));
    holdPicture("c", big(3));
    holdPicture("d", big(4));
    expect(deleted).toEqual([2]);

    backdrop();
    backdrop();
    holdPicture("e", big(5));
    expect(deleted).toEqual([2, 3]);

    poster();
    holdPicture("f", big(6));
    expect(deleted).toEqual([2, 3, 1]);
  });

  test("one larger than all the room is still kept track of, and freed", () => {
    holdPicture("a", big(1));
    holdPicture("wall", { imageId: 2, bytes: MAX_HELD_BYTES * 2 });
    expect(heldPicture("wall")?.imageId).toBe(2);
    expect(deleted).toEqual([1]);
    freePictures();
    expect(deleted).toEqual([1, 2]);
  });

  test("two uploads of one picture leave one", () => {
    expect(holdPicture("a", big(1)).imageId).toBe(1);
    expect(holdPicture("a", big(2)).imageId).toBe(1);
    expect(deleted).toEqual([2]);
    expect(__testing.count()).toBe(1);
  });

  test("every one is deleted by its own id, and never with a delete-all", () => {
    holdPicture("a", big(1));
    holdPicture("b", big(2));
    freePictures();
    expect(deleted).toEqual([1, 2]);
    expect(output.mock.calls.join("")).not.toContain("d=A");
    expect(__testing.count()).toBe(0);
  });

  test("a redraw frees them and tells whoever is showing one to send it again", () => {
    holdPicture("a", big(1));
    let told = 0;
    const stop = onPicturesLost(() => (told += 1));
    resendPictures();
    stop();
    resendPictures();
    expect(deleted).toEqual([1]);
    expect(told).toBe(1);
  });
});
