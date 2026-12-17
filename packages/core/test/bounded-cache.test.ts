import { describe, expect, test } from "bun:test";

import { BoundedTtlCache, setBoundedMapEntry } from "../src/bounded-cache";

describe("setBoundedMapEntry", () => {
  test("never exceeds maxEntries and evicts oldest entries first", () => {
    const map = new Map<string, number>();
    for (let i = 0; i < 10; i += 1) {
      setBoundedMapEntry(map, `k${i}`, i, 3);
    }
    expect(map.size).toBe(3);
    expect([...map.keys()]).toEqual(["k7", "k8", "k9"]);
  });

  test("updating an existing key refreshes recency without evicting siblings", () => {
    const map = new Map<string, number>();
    setBoundedMapEntry(map, "a", 1, 3);
    setBoundedMapEntry(map, "b", 2, 3);
    setBoundedMapEntry(map, "c", 3, 3);
    setBoundedMapEntry(map, "a", 10, 3);
    setBoundedMapEntry(map, "d", 4, 3);
    expect([...map.entries()]).toEqual([
      ["c", 3],
      ["a", 10],
      ["d", 4],
    ]);
  });

  test("non-positive maxEntries keeps the map empty", () => {
    const map = new Map<string, number>([["x", 1]]);
    setBoundedMapEntry(map, "y", 2, 0);
    expect(map.size).toBe(0);
  });
});

describe("BoundedTtlCache", () => {
  test("expires entries cleanly once clock advances past ttlMs", () => {
    let clock = 1_000;
    const cache = new BoundedTtlCache<string, string>({
      ttlMs: 500,
      maxEntries: 4,
      now: () => clock,
    });
    cache.set("a", "first");
    expect(cache.get("a")).toBe("first");
    expect(cache.has("a")).toBe(true);

    clock = 1_499;
    expect(cache.get("a")).toBe("first");

    clock = 1_500;
    expect(cache.get("a")).toBeUndefined();
    expect(cache.has("a")).toBe(false);
    expect(cache.size).toBe(0);
  });

  test("prunes expired entries before evicting live entries when full", () => {
    let clock = 1_000;
    const cache = new BoundedTtlCache<string, string>({
      ttlMs: 100,
      maxEntries: 2,
      now: () => clock,
    });
    cache.set("old", "expired", 50);
    cache.set("live", "kept", 500);

    clock = 1_060;
    cache.set("fresh", "new", 500);

    expect(cache.size).toBe(2);
    expect(cache.get("old")).toBeUndefined();
    expect(cache.get("live")).toBe("kept");
    expect(cache.get("fresh")).toBe("new");
  });

  test("remains strictly bounded when flooded with distinct keys", () => {
    let clock = 1_000;
    const cache = new BoundedTtlCache<string, number>({
      ttlMs: 60_000,
      maxEntries: 64,
      now: () => clock,
    });
    for (let i = 0; i < 1_000; i += 1) {
      clock += 1;
      cache.set(`key-${i}`, i);
    }
    expect(cache.size).toBe(64);
    expect(cache.get("key-0")).toBeUndefined();
    expect(cache.get("key-999")).toBe(999);
  });
});
