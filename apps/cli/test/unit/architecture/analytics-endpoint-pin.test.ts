import { describe, expect, test } from "bun:test";

import { DEFAULT_ANALYTICS_ENDPOINT } from "@/services/analytics/usage-analytics-service";

/**
 * The contract pins the default endpoint to a domain Kunai controls. Published
 * npm tarballs and compiled binaries are immutable, so the endpoint baked into
 * them must keep resolving no matter where the ingest happens to run today —
 * DNS can move; a hosting-platform hostname in a shipped binary cannot.
 *
 * Nothing previously bound the constant to that requirement. A well-meaning
 * swap to a `*.vercel.app` URL (or any platform subdomain) would have passed
 * every test while shipping an endpoint the project does not control.
 */
const CONTROLLED_DOMAIN = "kunai.kitsunekode.in";

describe("analytics default endpoint pin", () => {
  test("ships on a Kunai-controlled domain over https", () => {
    const url = new URL(DEFAULT_ANALYTICS_ENDPOINT);
    expect(url.protocol).toBe("https:");
    expect(
      url.hostname === CONTROLLED_DOMAIN || url.hostname.endsWith(`.${CONTROLLED_DOMAIN}`),
    ).toBe(true);
  });
});
