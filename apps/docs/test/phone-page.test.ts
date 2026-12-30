import { expect, spyOn, test } from "bun:test";

import { GET as download } from "@/app/phone/android/route";
import { GET } from "@/app/phone/Kunai.scriptable/route";
import PhonePage from "@/app/phone/page";
import { renderToStaticMarkup } from "react-dom/server";

test("the iPhone file is one Scriptable opens: a download with the script inside", async () => {
  const answer = await GET();
  expect(answer.headers.get("content-disposition")).toContain("Kunai.scriptable");
  expect(answer.headers.get("content-type")).toBe("application/octet-stream");
  const host = `${import.meta.dir}/../../iphone/src/host`;
  const parts = ["Kunai.js", "signature.min.js"].map((name) => Bun.file(`${host}/${name}`).text());
  const script = (await Promise.all(parts)).join("\n");
  expect(await answer.json()).toEqual({
    always_run_in_app: true,
    icon: { color: "pink", glyph: "play-circle" },
    name: "Kunai",
    script,
    share_sheet_inputs: [],
  });
});

test("the Android button follows the update feed without rebuilding the page", async () => {
  expect(renderToStaticMarkup(PhonePage())).toMatch(
    /href="\/phone\/android"[^>]*>Download for Android/,
  );
  const feed = spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected fetch"));
  try {
    for (const version of ["3.4.5", "3.4.6"]) {
      const url = `https://github.com/KitsuneKode/kunai/releases/download/android-v${version}/Kunai.apk`;
      feed.mockResolvedValueOnce(Response.json({ version, url }));
      const response = await download();
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(url);
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
    expect(feed.mock.calls[0]?.[0]).toBe(
      "https://raw.githubusercontent.com/KitsuneKode/kunai/published/android.json",
    );
  } finally {
    feed.mockRestore();
  }
});

test("a missing or unsafe Android manifest falls back to the mirror or release list", async () => {
  const feed = spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected fetch"));
  const url = "https://github.com/KitsuneKode/kunai/releases/download/android-v3.4.5/Kunai.apk";
  try {
    feed
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ version: "3.4.5", url }));
    expect((await download()).headers.get("location")).toBe(url);
    expect(feed.mock.calls[1]?.[0]).toBe(
      "https://cdn.jsdelivr.net/gh/KitsuneKode/kunai@published/android.json",
    );
    for (const bad of [
      Response.json({ version: "3.4.5", url: "https://example.org/Kunai.apk" }),
      Response.json({ version: "3.4.6", url }),
      new Response("unavailable", { status: 503 }),
    ]) {
      feed.mockResolvedValueOnce(bad).mockResolvedValueOnce(new Response("bad json"));
      expect((await download()).headers.get("location")).toBe(
        "https://github.com/KitsuneKode/kunai/releases?q=android-v",
      );
    }
  } finally {
    feed.mockRestore();
  }
});
