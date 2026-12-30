import { expect, test } from "bun:test";

import { onPlaybackStart, steady } from "../../../../src/app/serve/web/steady.js";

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

test("an Android HLS start with no picture leaves the fallback player available", () => {
  const video = Object.assign(new EventTarget(), { videoWidth: 0, paused: false });
  const starts: number[] = [];
  onPlaybackStart(
    video,
    () => true,
    () => starts.push(video.videoWidth),
  );
  const fire = (event: string) => video.dispatchEvent(new Event(event));
  fire("playing");
  fire("timeupdate");
  fire("error");
  expect(starts).toEqual([]);
  video.videoWidth = 720;
  fire("resize");
  expect(starts).toEqual([]);
  fire("playing");
  expect(starts).toEqual([720]);
});

test("a late first picture counts once and stale resizes cannot start another source", () => {
  const video = Object.assign(new EventTarget(), { videoWidth: 0, paused: false });
  let starts = 0;
  onPlaybackStart(
    video,
    () => true,
    () => starts++,
  );
  const fire = (event: string) => video.dispatchEvent(new Event(event));
  for (const event of ["emptied", "pause", "ended"]) {
    fire("playing");
    fire(event);
    video.videoWidth = 1280;
    fire("resize");
    video.videoWidth = 0;
  }
  expect(starts).toBe(0);
  fire("playing");
  video.videoWidth = 1280;
  fire("resize");
  fire("timeupdate");
  expect(starts).toBe(1);
});

test("other playback paths keep native playing events without waiting for video dimensions", () => {
  const video = Object.assign(new EventTarget(), { videoWidth: 0, paused: false });
  let starts = 0;
  onPlaybackStart(
    video,
    () => false,
    () => starts++,
  );
  video.dispatchEvent(new Event("playing"));
  expect(starts).toBe(1);
});
