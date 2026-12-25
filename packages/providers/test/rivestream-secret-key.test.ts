import { describe, expect, test } from "bun:test";

import { generateSecretKey } from "../src/rivestream/direct";

/**
 * Rotation canary for the Rivestream `secretKey` scheme.
 *
 * `generateSecretKey` is a local port of the site's MurmurHash + `cArray`
 * salt construction. Upstream rotates every constant at once, and a rotation
 * otherwise surfaces as 401 resolve failures, not a failing test (see the
 * known failure modes in `.docs/provider-dossiers/rivestream.md`). These
 * pinned vectors fail fast in
 * CI when the salt or hash rotates.
 */
describe("rivestream secretKey generation", () => {
  test("matches the pinned vectors for known TMDB ids", () => {
    expect(generateSecretKey("550")).toBe("NDQzM2UwYzI=");
    expect(generateSecretKey("1396")).toBe("Nzg3ZmU5YTI=");
    expect(generateSecretKey("1423191")).toBe("LTU1MTIzOGEz");
  });
});
