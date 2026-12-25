import { describe, expect, test } from "bun:test";

import { PUBLIC_METRICS_CACHE_CONTROL } from "../src/public-metrics";

describe("public metrics cache policy", () => {
  test("stale window is not shorter than the shared cache window", () => {
    const read = (directive: string): number => {
      const match = new RegExp(`${directive}=(\\d+)`).exec(PUBLIC_METRICS_CACHE_CONTROL);
      if (!match?.[1]) throw new Error(`missing directive: ${directive}`);
      return Number(match[1]);
    };
    expect(read("stale-while-revalidate")).toBeGreaterThanOrEqual(read("s-maxage"));
  });
});
