import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import sitemap from "../app/sitemap";
import { docsSiteUrl } from "../lib/site";
import { siteVerification } from "../lib/site-verification";
import { pageProblems } from "../scripts/check-site";
import { createDocLastModified } from "../scripts/doc-last-modified";
import { fetchFullHistory } from "../scripts/full-history";

const APP = path.resolve(import.meta.dir, "../app");

describe("the sitemap lists exactly the pages that may be found", () => {
  test("every page that takes no parameter is listed, unless it says noindex", async () => {
    const listed = new Set((await sitemap()).map((entry) => entry.url));
    const files = [...new Bun.Glob("**/page.tsx").scanSync(APP)].filter(
      (file) => !file.includes("["),
    );
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const route = path
        .dirname(file)
        .split(path.sep)
        .filter((part) => part !== "." && !part.startsWith("("))
        .join("/");
      const hidden = (await Bun.file(path.join(APP, file)).text()).includes("noindex: true");
      const url = route ? `${docsSiteUrl}/${route}` : docsSiteUrl;
      expect(listed.has(url), route || "home").toBe(!hidden);
    }
  });

  test("no date is in the future", async () => {
    for (const { url, lastModified } of await sitemap()) {
      if (lastModified === undefined) continue;
      const time = new Date(lastModified).getTime();
      expect(Number.isFinite(time), url).toBe(true);
      expect(time, url).toBeLessThanOrEqual(Date.now() + 86_400_000);
    }
  });
});

describe("page dates on a build server that cloned ten commits", () => {
  test("the history is fetched, and a guide gets the date of its own last change", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kunai-shallow-"));
    const full = path.join(root, "full");
    const shallow = path.join(root, "shallow");
    const git = async (cwd: string, date: string, ...args: string[]) => {
      const child = Bun.spawn(["git", "-c", "commit.gpgsign=false", ...args], {
        cwd,
        env: {
          ...Object.fromEntries(
            Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
          ),
          GIT_AUTHOR_NAME: "Fixture",
          GIT_COMMITTER_NAME: "Fixture",
          GIT_AUTHOR_EMAIL: "fixture@example.invalid",
          GIT_COMMITTER_EMAIL: "fixture@example.invalid",
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        },
        stdout: "ignore",
        stderr: "ignore",
      });
      expect(await child.exited).toBe(0);
    };
    try {
      await mkdir(full);
      await git(full, "2025-01-01T00:00:00Z", "init");
      await git(full, "2025-01-01T00:00:00Z", "config", "uploadpack.allowFilter", "true");
      for (const [name, date] of [
        ["guide", "2025-01-01T00:00:00Z"],
        ["other", "2025-02-01T00:00:00Z"],
      ] as const) {
        await Bun.write(path.join(full, `${name}.mdx`), name);
        await git(full, date, "add", ".");
        await git(full, date, "commit", "-m", name);
      }
      const url = pathToFileURL(full).href;
      await git(root, "2025-03-01T00:00:00Z", "clone", "--depth=1", url, shallow);
      expect(await createDocLastModified(shallow)("guide.mdx")).toBeUndefined();

      expect(await fetchFullHistory(shallow, url)).toBe(true);
      expect((await createDocLastModified(shallow)("guide.mdx"))?.toISOString()).toBe(
        "2025-01-01T00:00:00.000Z",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("a history that cannot be fetched leaves the build running without dates", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kunai-no-history-"));
    try {
      expect(await fetchFullHistory(root, "file:///nowhere")).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("proof of ownership", () => {
  test("there is no tag until a code is set", () => {
    expect(siteVerification({})).toBeUndefined();
    expect(siteVerification({ GOOGLE_SITE_VERIFICATION: "  " })).toBeUndefined();
  });

  test("each code becomes the tag its owner looks for", () => {
    expect(
      siteVerification({ GOOGLE_SITE_VERIFICATION: "g-1", BING_SITE_VERIFICATION: " b-1 " }),
    ).toEqual({ google: "g-1", other: { "msvalidate.01": "b-1" } });
    expect(siteVerification({ BING_SITE_VERIFICATION: "b-1" })).toEqual({
      other: { "msvalidate.01": "b-1" },
    });
  });
});

describe("bun run check:site", () => {
  const good = `<head><title>A</title><meta name="description" content="B"/><link rel="canonical" href="https://x.test/a"/></head><h1>A</h1><SCRIPT>"<h1>not a heading</h1>"</SCRIPT ><h2>B</h2>`;
  const answer = (body: string, status = 200) => ({ status, headers: new Headers(), body });

  test("a sound page has nothing to report, and a server error is named", () => {
    expect(pageProblems("https://x.test/a", answer(good))).toEqual([]);
    expect(pageProblems("https://x.test/a", answer("", 500))).toEqual(["answers 500"]);
  });

  test("it notices a wrong canonical, noindex and a skipped heading", () => {
    const bad = good
      .replace("x.test/a", "x.test/b")
      .replace("<h2>B</h2>", `<h3>B</h3><meta name="robots" content="noindex, follow"/>`);
    expect(pageProblems("https://x.test/a", answer(bad))).toEqual([
      "canonical is https://x.test/b",
      "is listed but says noindex",
      "skips a heading level",
    ]);
  });
});
