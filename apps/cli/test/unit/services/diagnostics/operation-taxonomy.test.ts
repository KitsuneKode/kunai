import { describe, expect, test } from "bun:test";

import { DIAGNOSTIC_OPERATION_CATALOG } from "@/services/diagnostics/operation-taxonomy";

describe("diagnostic operation taxonomy", () => {
  test("does not duplicate operation names across categories", () => {
    const names = DIAGNOSTIC_OPERATION_CATALOG.map((entry) => entry.operation);
    expect(new Set(names).size).toBe(names.length);
  });
});
