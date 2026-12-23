import { expect, test } from "bun:test";

import { changedSince, indexNowRequest } from "../lib/index-now";

const SITEMAP = `<urlset>
<url><loc>https://site.test/new</loc><lastmod>2026-12-20T10:00:00.000Z</lastmod></url>
<url><loc>https://site.test/old</loc><lastmod>2026-11-01T10:00:00.000Z</lastmod></url>
<url><loc>https://site.test/undated</loc></url>
</urlset>`;

test("only pages that changed since the day are sent", () => {
  expect(changedSince(SITEMAP, new Date("2026-12-01"))).toEqual(["https://site.test/new"]);
  expect(changedSince(SITEMAP, new Date("2027-01-01"))).toEqual([]);
});

test("the request points at the key on the same site", () => {
  expect(indexNowRequest("https://site.test", "abcd1234", ["https://site.test/new"])).toEqual({
    host: "site.test",
    key: "abcd1234",
    keyLocation: "https://site.test/indexnow-key.txt",
    urlList: ["https://site.test/new"],
  });
});

test("a missing or odd key stops before anything is sent", () => {
  expect(() => indexNowRequest("https://site.test", "", [])).toThrow("INDEXNOW_KEY");
  expect(() => indexNowRequest("https://site.test", "has space", [])).toThrow("INDEXNOW_KEY");
});
