import { expect, test } from "bun:test";

import { getVidlinkKnownCatalog } from "../src/catalogs/vidlink";

test("VidLink catalog does not expose transport internals as user-facing copy", () => {
  const [entry] = getVidlinkKnownCatalog();

  expect(entry?.label).toBe("VidLink");
  expect(entry?.subtitle).toBeUndefined();
});
