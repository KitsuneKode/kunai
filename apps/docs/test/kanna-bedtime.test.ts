import { describe, expect, test } from "bun:test";

import { createBedtime, recall, remember } from "../lib/kanna/bedtime";

function box(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const blocked = () => {
  throw new Error("storage is blocked");
};

describe("sending Kanna to bed", () => {
  test("is remembered on the next visit, and so is calling her back", () => {
    const storage = box();
    expect(createBedtime(() => storage).inBed()).toBe(false);
    createBedtime(() => storage).set(true);
    expect(createBedtime(() => storage).inBed()).toBe(true);
    createBedtime(() => storage).set(false);
    expect(createBedtime(() => storage).inBed()).toBe(false);
  });

  test("someone who dismissed the old roamer does not get a new one", () => {
    const storage = box({ "kunai.roamer.dismissed": "1" });
    const bedtime = createBedtime(() => storage);
    expect(bedtime.inBed()).toBe(true);
    bedtime.set(false);
    expect(createBedtime(() => storage).inBed()).toBe(false);
  });

  test("holds until the page closes when storage is blocked", () => {
    const bedtime = createBedtime(blocked);
    expect(bedtime.inBed()).toBe(false);
    bedtime.set(true);
    expect(bedtime.inBed()).toBe(true);
  });

  test("tells every button, and forgets the ones that are gone", () => {
    const bedtime = createBedtime(() => box());
    let heard = 0;
    const stop = bedtime.subscribe(() => heard++);
    bedtime.set(true);
    stop();
    bedtime.set(false);
    expect(heard).toBe(1);
  });
});

describe("what she remembers", () => {
  const memory = { pets: 4, lastSeen: 1000, spot: { ledge: "/#1.0", at: 0.4 } };

  test("comes back as it was", () => {
    const storage = box();
    remember(storage, memory);
    expect(recall(storage)).toEqual(memory);
  });

  test("damaged or strange notes are ignored", () => {
    for (const value of ["{", "[]", "7", '{"pets":"many"}']) {
      expect(recall(box({ "kunai.kanna": value }))).toBeUndefined();
    }
    const placeless = box({ "kunai.kanna": '{"pets":1,"lastSeen":2,"spot":{}}' });
    expect(recall(placeless)).toEqual({ pets: 1, lastSeen: 2, spot: null });
  });
});
