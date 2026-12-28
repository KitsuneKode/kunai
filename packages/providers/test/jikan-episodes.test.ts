import { describe, expect, test } from "bun:test";

import { createJikanEpisodeClient } from "../src/shared/jikan-episodes";

type Answer = (page: number, call: number, malId: number) => Response | Error;

/** A Jikan with its own clock: sleeping moves the clock, nothing really waits. */
function fakeJikan(answer: Answer) {
  let clock = 1_000_000;
  const requests: { readonly url: string; readonly at: number }[] = [];
  const client = createJikanEpisodeClient({
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetch: async (input) => {
      requests.push({ url: input, at: clock });
      const url = new URL(input);
      const malId = Number(url.pathname.split("/")[3]);
      const result = answer(Number(url.searchParams.get("page")), requests.length, malId);
      if (result instanceof Error) throw result;
      return result;
    },
  });
  return {
    client,
    requests,
    pass: (ms: number) => {
      clock += ms;
    },
  };
}

function listing(total: number) {
  return (page: number): Response => {
    const first = (page - 1) * 100 + 1;
    const count = Math.max(0, Math.min(100, total - first + 1));
    return Response.json({
      data: Array.from({ length: count }, (_, i) => ({
        mal_id: first + i,
        title: `Title ${first + i}`,
        aired: "2002-10-03T00:00:00+00:00",
        filler: (first + i) % 10 === 0,
        recap: first + i === 7,
      })),
      pagination: { has_next_page: first + count <= total },
    });
  };
}

describe("reading a long show from Jikan", () => {
  test("every page arrives, with the marks and the day each episode aired", async () => {
    const { client, requests } = fakeJikan(listing(1180));
    const list = await client.load(21);
    expect(list.complete).toBe(true);
    expect(list.episodes).toHaveLength(1180);
    expect(requests).toHaveLength(12);
    expect(list.episodes.filter((row) => row.filler)).toHaveLength(118);
    expect(list.episodes[6]).toEqual({
      number: 7,
      title: "Title 7",
      airDate: "2002-10-03",
      filler: false,
      recap: true,
    });
  });

  test("requests keep under three a second and sixty a minute", async () => {
    const { client, requests } = fakeJikan(listing(1000));
    await Promise.all(Array.from({ length: 12 }, (_, i) => client.load(i + 1)));
    expect(requests).toHaveLength(120);
    const mostWithin = (ms: number) =>
      Math.max(
        ...requests.map(
          (from) => requests.filter((r) => r.at >= from.at && r.at < from.at + ms).length,
        ),
      );
    expect(mostWithin(1_000)).toBeLessThanOrEqual(3);
    expect(mostWithin(60_000)).toBeLessThanOrEqual(60);
  });

  test("two readers of one show share the requests", async () => {
    const { client, requests } = fakeJikan(listing(250));
    const [a, b] = await Promise.all([client.load(20), client.load(20)]);
    await client.load(20);
    expect(a).toEqual(b);
    expect(requests).toHaveLength(3);
  });

  test("too many requests is waited out for as long as Jikan asks", async () => {
    const pages = listing(200);
    const { client, requests } = fakeJikan((page, call) =>
      call === 2
        ? new Response("", { status: 429, headers: { "retry-after": "30" } })
        : pages(page),
    );
    const list = await client.load(20);
    expect(list.complete).toBe(true);
    expect(list.episodes).toHaveLength(200);
    const [, refused, retried] = requests;
    expect((retried?.at ?? 0) - (refused?.at ?? 0)).toBeGreaterThanOrEqual(30_000);
  });

  test("a show cut short says so, and goes on from the missing page", async () => {
    const pages = listing(300);
    let broken = true;
    const { client, requests } = fakeJikan((page) =>
      broken && page === 3 ? new Response("", { status: 504 }) : pages(page),
    );
    const first = await client.load(20);
    expect(first.complete).toBe(false);
    expect(first.episodes).toHaveLength(200);

    broken = false;
    const asked = requests.length;
    const second = await client.load(20);
    expect(second.complete).toBe(true);
    expect(second.episodes).toHaveLength(300);
    expect(requests.slice(asked).map((r) => new URL(r.url).searchParams.get("page"))).toEqual([
      "3",
    ]);
  });

  test("an empty page that promises more is not the end of the list", async () => {
    const pages = listing(300);
    const { client } = fakeJikan((page) =>
      page === 2 ? Response.json({ data: [], pagination: { has_next_page: true } }) : pages(page),
    );
    expect((await client.load(20)).complete).toBe(false);
  });

  test("a Jikan that does not answer is left alone for a while", async () => {
    let down = true;
    const pages = listing(10);
    const { client, requests, pass } = fakeJikan((page) =>
      down ? new Error("connection timed out") : pages(page),
    );
    expect(await client.load(20)).toEqual({ episodes: [], complete: false });
    const asked = requests.length;
    await client.load(21);
    await client.load(22);
    expect(requests).toHaveLength(asked);

    down = false;
    pass(5 * 60_000);
    expect((await client.load(20)).complete).toBe(true);
  });
});
