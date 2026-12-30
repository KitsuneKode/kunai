import { afterEach, expect, test } from "bun:test";

import { createPhoneAnswers } from "@/app/serve/phone-answers";

import { cleanupPlayback, MP4, SHOW, stream, harness } from "./phone-playback-harness";
import { createStubPhoneAnswersDeps } from "./phone-test-fixtures";
afterEach(cleanupPlayback);
const B = "https://cdn.example/b.mp4";
test("an active phone can request a keyless track after Play, with no third-party URL in the answer", async () => {
  const { play, phone } = harness({
    streams: [stream(B)],
    files: { [B]: MP4 },
    subtitleAddon: true,
  });
  const answer = createPhoneAnswers(createStubPhoneAnswersDeps({ playback: phone }));
  const title = { ...SHOW, externalIds: { tmdbId: "1", imdbId: "tt0012000" } };
  const get = globalThis.fetch;
  const urls: string[] = [];
  const endpoint = "https://api.thesubtitledb.org/integrations/stremio/s/phonefixture.vtt";
  try {
    globalThis.fetch = Object.assign(
      async (input: string | Request | URL) => {
        const url = String(input);
        urls.push(url);
        return url === endpoint
          ? new Response("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n")
          : Response.json({ subtitles: [{ lang: "eng", url: endpoint }] });
      },
      { preconnect: get.preconnect },
    );
    const session = (await play({ title }))?.session;
    expect(urls).toEqual([]);
    const ask = (path: string, device = "phone") =>
      answer(new Request("https://phone.invalid" + path), {}, device, new AbortController().signal);
    const path = "/api/subtitles?session=" + session;
    expect(await (await ask(path, "other")).json()).toEqual({ subtitles: [] });
    expect(urls).toEqual([]);
    const src = "/s/" + session + "/99";
    expect(await (await ask(path)).json()).toEqual({
      subtitles: [{ src, label: "English", language: "en" }],
    });
    expect(await (await ask(src)).text()).toContain("Hi");
    expect((await ask(src, "other")).status).toBe(404);
    await ask(path);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toEndWith("/subtitles/series/tt0012000:1:3.json");
  } finally {
    globalThis.fetch = get;
    phone.stop("phone");
  }
});

test("a press with search off can choose another language without enabling background requests", async () => {
  const { play, phone } = harness({
    streams: [stream(B)],
    files: { [B]: MP4 },
    subtitleLanguage: "none",
  });
  const answer = createPhoneAnswers(createStubPhoneAnswersDeps({ playback: phone }));
  const title = { ...SHOW, externalIds: { tmdbId: "1", imdbId: "tt0012001" } };
  const saved = globalThis.fetch;
  const urls: string[] = [];
  const endpoint = "https://api.thesubtitledb.org/integrations/stremio/s/spanishfixture.vtt";
  try {
    globalThis.fetch = Object.assign(
      async (input: string | Request | URL) => {
        const url = String(input);
        urls.push(url);
        return url === endpoint
          ? new Response("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola\n")
          : Response.json({ subtitles: [{ lang: "spa", url: endpoint }] });
      },
      { preconnect: saved.preconnect },
    );
    const id = (await play({ title }))?.session;
    const ask = async (extra: string) =>
      (
        await answer(
          new Request("https://phone.invalid/api/subtitles?session=" + id + extra),
          {},
          "phone",
          new AbortController().signal,
        )
      ).json();
    expect(await ask("&language=es")).toEqual({ subtitles: [] });
    expect(await ask("&more=1")).toMatchObject({ subtitles: [], needsLanguage: true });
    expect(urls).toHaveLength(0);
    expect(await ask("&more=1&language=es")).toMatchObject({
      subtitles: [{ language: "es", label: "Spanish", src: "/s/" + id + "/99" }],
      offerAutomatic: true,
    });
    expect(await ask("&more=1&language=fr")).toMatchObject({
      subtitles: [],
      message: "No French subtitles found.",
    });
    expect(await ask("")).toEqual({ subtitles: [] });
    expect(urls).toHaveLength(3);
  } finally {
    globalThis.fetch = saved;
    phone.close();
  }
});
