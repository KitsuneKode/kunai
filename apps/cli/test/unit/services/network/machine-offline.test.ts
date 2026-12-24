import { expect, test } from "bun:test";

import { isMachineOffline } from "@/services/network/machine-offline";

test("one host that answers means the computer is online", async () => {
  const lookup = async (host: string) => {
    if (host !== "github.com") throw new Error("ENOTFOUND");
  };
  expect(await isMachineOffline(lookup)).toBe(false);
});

test("no host answering means it is offline", async () => {
  const lookup = async () => {
    throw new Error("EAI_AGAIN");
  };
  expect(await isMachineOffline(lookup)).toBe(true);
});

test("a resolver that never answers counts as offline", async () => {
  expect(await isMachineOffline(() => new Promise(() => {}), 1)).toBe(true);
});
