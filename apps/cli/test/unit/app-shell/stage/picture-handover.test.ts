import { afterEach, expect, jest, test } from "bun:test";

import { createPictureHandover } from "@/app-shell/stage/picture-handover";

afterEach(() => {
  jest.useRealTimers();
});

function handover() {
  jest.useFakeTimers();
  let drops = 0;
  const picture = createPictureHandover(() => {
    drops += 1;
  });
  return { picture, drops: () => drops };
}

test("the next screen takes the picture over and nothing is left running", () => {
  const { picture, drops } = handover();
  const [first, second] = [Symbol("first"), Symbol("second")];
  picture.claim(first);
  picture.leave(first, true);
  picture.claim(second);
  expect(jest.getTimerCount()).toBe(0);
  jest.advanceTimersByTime(1_000);
  expect(drops()).toBe(0);
});

test("a picture nobody takes over goes, once", () => {
  const { picture, drops } = handover();
  const only = Symbol("only");
  picture.claim(only);
  picture.leave(only, true);
  expect(drops()).toBe(0);
  jest.advanceTimersByTime(1_000);
  expect(drops()).toBe(1);
  expect(jest.getTimerCount()).toBe(0);
});

test("a screen that already gave the picture up cannot take it down", () => {
  const { picture, drops } = handover();
  const [first, second] = [Symbol("first"), Symbol("second")];
  picture.claim(first);
  picture.claim(second);
  picture.leave(first, true);
  picture.leave(first, false);
  expect(jest.getTimerCount()).toBe(0);
  expect(drops()).toBe(0);
});
