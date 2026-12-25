import { describe, expect, test } from "bun:test";

import {
  findCheckoutOrderViolations,
  findCompositeCheckoutViolations,
} from "../../../../../scripts/ci-bootstrap-contract";

// A *local* composite action (`uses: ./.github/actions/...`) can only be
// resolved once the repository is on disk. A job whose first step is such an
// action fails before any checkout inside that action could run — which is how
// the release workflow broke silently while every local gate stayed green.
//
// The rule itself lives in scripts/ci-bootstrap-contract.ts so CI, this test,
// and a human running it by hand all share one implementation.

describe("CI bootstrap contract", () => {
  test("the shared setup composite does not check out the repository itself", () => {
    expect(findCompositeCheckoutViolations()).toEqual([]);
  });

  test("every local composite use is preceded by a checkout in the same job", () => {
    expect(findCheckoutOrderViolations()).toEqual([]);
  });
});
