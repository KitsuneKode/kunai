import { describe, expect, test } from "bun:test";

import { readServerLine } from "@/infra/syncplay/syncplay-messages";
import type { JsonObject } from "@kunai/types";

const read = (message: JsonObject) => readServerLine(JSON.stringify(message));

describe("a line from the server", () => {
  test("can hold several commands", () => {
    const words = read({
      Set: {
        user: { Ana: { room: { name: "r" }, file: { name: "Dune", duration: 9_000, size: 0 } } },
        ready: { username: "Sam", isReady: false, manuallyInitiated: true },
      },
      Chat: { username: "Ana", message: "hello" },
    });
    expect(words).toEqual([
      {
        kind: "person",
        name: "Ana",
        room: "r",
        file: { name: "Dune", duration: 9_000 },
        event: null,
        kunai: false,
      },
      { kind: "ready", name: "Sam", ready: false },
      { kind: "chat", name: "Ana", text: "hello" },
    ]);
  });

  test("tells Kunai copies from other programs, in a list and on arrival", () => {
    expect(
      read({
        List: {
          r: {
            Ana: { file: {}, isReady: null, features: { kunai: true } },
            Sam: { file: { name: "x", duration: 1 }, isReady: true, features: {} },
          },
        },
      }),
    ).toEqual([
      {
        kind: "people",
        rooms: new Map([
          [
            "r",
            [
              { name: "Ana", file: null, ready: null, kunai: true },
              { name: "Sam", file: { name: "x", duration: 1 }, ready: true, kunai: false },
            ],
          ],
        ]),
      },
    ]);
    expect(
      read({ Set: { user: { Ana: { event: { joined: true, features: { kunai: true } } } } } }),
    ).toMatchObject([{ kind: "person", event: "joined", kunai: true }]);
  });

  test.each([
    "",
    "not json",
    "[]",
    "null",
    "42",
    '{"State":null}',
    '{"Set":{"user":{"Ana":"here"}}}',
    '{"Hello":{"username":5}}',
    '{"Chat":{"message":["x"]}}',
  ])("that makes no sense says nothing: %s", (line) => {
    expect(readServerLine(line)).toEqual([]);
  });

  test("a state without a usable place has no playstate", () => {
    expect(read({ State: { playstate: { position: "12", paused: true } } })).toMatchObject([
      { kind: "state", playstate: null },
    ]);
  });
});
