import { expect, test } from "bun:test";

import { createRoomSync } from "@/services/together/room-sync";

function watching(duration: number) {
  const sync = createRoomSync();
  sync.read({ position: 100, paused: false, at: 0, duration, loading: false });
  sync.follow({ leading: true });
  return sync;
}

const jumpTo = (position: number) =>
  ({ position, paused: false, at: 1, seek: true, mine: false }) as const;

test("a jump past the end of this copy stops short of it, so it is not finished", () => {
  expect(watching(1_400).hear(jumpTo(1_440), 1)).toEqual([{ kind: "go", to: 1_399 }]);
  expect(watching(1_400).hear(jumpTo(1e12), 1)).toEqual([{ kind: "go", to: 1_399 }]);
});

test("a jump inside it, or before its start, goes where it can", () => {
  expect(watching(1_400).hear(jumpTo(700), 1)).toEqual([{ kind: "go", to: 700 }]);
  expect(watching(1_400).hear(jumpTo(-30), 1)).toEqual([{ kind: "go", to: 0 }]);
  expect(watching(0).hear(jumpTo(700), 1)).toEqual([{ kind: "go", to: 700 }]);
});
