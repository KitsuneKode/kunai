import { describe, expect, test } from "bun:test";

import nextConfig from "@/next.config.mjs";

import { generateStaticParams, GET } from "../app/guide-text/[...slug]/route";
import { GET as indexNowKey } from "../app/indexnow-key.txt/route";
import { GET as shortList } from "../app/llms.txt/route";
import { NATIVE_INSTALL_PS1, NATIVE_INSTALL_SH } from "../lib/install-commands";
import { docsSiteUrl } from "../lib/site";
import { source } from "../lib/source";

const read = (...slug: string[]) =>
  GET(new Request("https://example.test"), {
    params: Promise.resolve({ slug: ["docs", ...slug] }),
  });

describe("a guide as Markdown", () => {
  test("every guide has a file, and the guide list only links to files that exist", async () => {
    const files = new Set(generateStaticParams().map(({ slug }) => `/${slug.join("/")}.md`));
    expect(files.size).toBe(source.getPages().length);
    const list = await shortList().then((answer) => answer.text());
    const linked = [...list.matchAll(/\]\(([^)]+\.md)\)/g)].map(([, url = ""]) =>
      url.replace(docsSiteUrl, ""),
    );
    expect(linked.toSorted()).toEqual([...files].toSorted());
  });

  test("names the page people read as the original, and stays out of search", async () => {
    const answer = await read("users", "youtube");
    expect(answer.headers.get("Content-Type")).toContain("text/markdown");
    expect(answer.headers.get("Link")).toBe(`<${docsSiteUrl}/docs/users/youtube>; rel="canonical"`);
    expect(answer.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  test("the first guide still says how to install, though the page draws that part", async () => {
    const text = await (await read("users", "getting-started")).text();
    expect(text).toContain(NATIVE_INSTALL_SH);
    expect(text).toContain(NATIVE_INSTALL_PS1);
  });

  test("the front page of the docs lists the guides", async () => {
    const text = await (await read()).text();
    expect(text).toContain("## Set up Kunai");
    expect(text).toContain(`](${docsSiteUrl}/docs/users/getting-started)`);
  });

  test("a reader that asks for Markdown gets it at the page's own address", async () => {
    const rewrites = await nextConfig.rewrites?.();
    if (!rewrites || Array.isArray(rewrites)) throw new Error("the rewrites run before the pages");
    const asked = rewrites.beforeFiles?.filter((rule) => rule.has) ?? [];
    expect(asked.map((rule) => rule.source)).toEqual(["/docs", "/docs/:path*"]);
    const accept = new RegExp(`^${asked[0]?.has?.[0]?.value}$`);
    expect(accept.test("text/markdown, text/html;q=0.8")).toBe(true);
    expect(accept.test("text/html,application/xhtml+xml,*/*;q=0.8")).toBe(false);
  });
});

test("without a key the site has no IndexNow file", () => {
  const before = process.env.INDEXNOW_KEY;
  delete process.env.INDEXNOW_KEY;
  try {
    expect(() => indexNowKey()).toThrow();
  } finally {
    if (before !== undefined) process.env.INDEXNOW_KEY = before;
  }
});
