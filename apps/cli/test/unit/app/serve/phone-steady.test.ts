import { expect, test } from "bun:test";

import { steady } from "../../../../src/app/serve/web/steady.js";

function watched() {
  const video = { currentTime: 0, readyState: 4 };
  const told: string[] = [];
  let time = 0;
  const look = steady(
    video,
    {
      waiting: () => told.push("waiting"),
      moving: () => told.push("moving"),
      stuck: () => told.push("stuck"),
    },
    () => time,
  );
  const seconds = (count: number, { moves = false, shouldPlay = true } = {}) => {
    for (let second = 0; second < count; second += 1) {
      time += 1000;
      if (moves) video.currentTime += 1;
      look(shouldPlay);
    }
  };
  return { video, told, seconds };
}

test("a video that plays, or waits for a moment, is left alone", () => {
  const { told, seconds } = watched();
  seconds(30, { moves: true });
  seconds(1);
  seconds(5, { moves: true });
  expect(told).toEqual([]);
});

test("a jump that takes a while says so, and stops saying so when the picture is back", () => {
  const { told, seconds } = watched();
  seconds(5, { moves: true });
  seconds(6);
  seconds(1, { moves: true });
  expect(told).toEqual(["waiting", "moving"]);
});

test("a video that lost its stream gets help, even though its clock went back to zero", () => {
  const { video, told, seconds } = watched();
  seconds(5, { moves: true });
  Object.assign(video, { currentTime: 0, readyState: 0 });
  seconds(8);
  expect(told).toEqual(["waiting", "stuck"]);
});

test("a video someone paused is not stuck", () => {
  const { told, seconds } = watched();
  seconds(5, { moves: true });
  seconds(60, { shouldPlay: false });
  expect(told).toEqual([]);
});
