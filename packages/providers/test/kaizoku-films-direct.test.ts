import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { kaizokuFilmsProviderModule } from "../src/kaizoku-films/direct";
import polaris from "./fixtures/kaizoku-films/polaris.json";

const FILM: ProviderResolveInput = {
  title: { id: "tmdb:438631", kind: "movie", title: "Dune", tmdbId: "438631" },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};
const EPISODE: ProviderResolveInput = {
  title: { id: "tmdb:95396", kind: "series", title: "Severance", tmdbId: "95396" },
  episode: { season: 2, episode: 3 },
  mediaKind: "series",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="eng",NAME="English",DEFAULT=YES,URI="en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=19000000,RESOLUTION=3840x1600,AUDIO="audio"
video.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x534,AUDIO="audio"
small.m3u8
`;
const MEDIA = "#EXTM3U\n#EXTINF:6,\nseg.ts\n#EXT-X-ENDLIST\n";
const NOTHING = { success: true, data: { sources: [], subtitles: [] } };

const NEPTUNE = {
  success: true,
  data: {
    sources: [{ url: "https://media.example.test/neptune/master.m3u8", type: "hls" }],
    subtitles: null,
  },
};

type Answers = { readonly polaris?: typeof polaris; readonly neptune?: typeof NEPTUNE };

function transportStream(): Uint8Array {
  const bytes = new Uint8Array(188 * 32);
  for (let packet = 0; packet < 32; packet += 1) bytes[packet * 188] = 0x47;
  return bytes;
}

/** The site, with the named servers holding the title and every other one empty. */
function site(answers: Answers, deadPath?: string) {
  const asked: URL[] = [];
  const context: ProviderRuntimeContext = {
    providerId: "kaizoku-films",
    now: () => "2026-12-24T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (input: string | URL | Request) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.pathname.includes("/streams/movies/sources/")) {
          asked.push(url);
          const server = url.searchParams.get("provider");
          if (server === "polaris") return Response.json(answers.polaris ?? NOTHING);
          return Response.json((server === "neptune" && answers.neptune) || NOTHING);
        }
        if (url.hostname !== "media.example.test") return new Response("[]", { status: 404 });
        if (deadPath && url.pathname.startsWith(deadPath)) {
          return new Response("gone", { status: 404 });
        }
        if (url.pathname.endsWith("/master.m3u8")) return new Response(MASTER);
        if (url.pathname.endsWith(".m3u8")) return new Response(MEDIA);
        return new Response(transportStream(), {
          status: 206,
          headers: { "content-type": "video/mp2t" },
        });
      },
    },
  };
  const servers = () => asked.map((url) => url.searchParams.get("provider"));
  return { context, asked, servers };
}

describe("Kaizoku Films", () => {
  test("plays the film from the best server, with its own subtitles, and asks no other", async () => {
    const { context, asked, servers } = site({ polaris });
    const result = await kaizokuFilmsProviderModule.resolve(FILM, context);

    expect(result.status).toBe("resolved");
    expect(result.streams[0]).toMatchObject({
      url: "https://media.example.test/polaris/master.m3u8",
      qualityLabel: "2160p",
      audioLanguages: ["en"],
    });
    expect(result.subtitles[0]).toMatchObject({
      url: "https://media.example.test/polaris/en.sub",
      language: "en",
    });
    expect(servers()).toEqual(["polaris"]);
    expect(asked[0]?.pathname).toEndWith("/sources/438631");
    expect(asked[0]?.searchParams.get("type")).toBe("movie");
  });

  test("asks for the episode that was picked", async () => {
    const { context, asked } = site({ polaris });
    await kaizokuFilmsProviderModule.resolve(EPISODE, context);

    expect(asked[0]?.pathname).toEndWith("/sources/95396");
    expect(Object.fromEntries(asked[0]?.searchParams ?? [])).toMatchObject({
      type: "tv",
      season: "2",
      episode: "3",
    });
  });

  test("moves on when the best server does not have it", async () => {
    const { context, servers } = site({ neptune: NEPTUNE });
    const result = await kaizokuFilmsProviderModule.resolve(FILM, context);

    expect(result.streams[0]?.url).toBe("https://media.example.test/neptune/master.m3u8");
    expect(servers()).toEqual(["polaris", "neptune", "spica"]);
  });

  test("moves on when the best server names a stream that does not play", async () => {
    const { context } = site({ polaris, neptune: NEPTUNE }, "/polaris/");
    const result = await kaizokuFilmsProviderModule.resolve(FILM, context);

    expect(result.status).toBe("resolved");
    expect(result.streams.map((stream) => stream.url)).not.toContain(
      "https://media.example.test/polaris/master.m3u8",
    );
  });

  test("asks a server picked by hand first, and the best one when that fails", async () => {
    const picked = { ...FILM, preferredSourceId: "source:kaizoku-films:neptune" };
    const works = site({ polaris, neptune: NEPTUNE });
    const result = await kaizokuFilmsProviderModule.resolve(picked, works.context);
    expect(result.streams[0]?.url).toBe("https://media.example.test/neptune/master.m3u8");
    expect(works.servers()).toEqual(["neptune", "spica"]);

    const gone = site({ polaris });
    const other = await kaizokuFilmsProviderModule.resolve(picked, gone.context);
    expect(other.streams[0]?.url).toBe("https://media.example.test/polaris/master.m3u8");
  });

  test("says nothing was found once every server was asked", async () => {
    const { context, servers } = site({});
    const result = await kaizokuFilmsProviderModule.resolve(FILM, context);

    expect(result.status).not.toBe("resolved");
    expect(result.streams).toEqual([]);
    expect(servers()).toHaveLength(7);
  });

  test("asks nothing for a title without a TMDB id", async () => {
    const { context, asked } = site({ polaris });
    const result = await kaizokuFilmsProviderModule.resolve(
      { ...FILM, title: { id: "anilist:1", kind: "movie", title: "Unknown" } },
      context,
    );
    expect(result.status).not.toBe("resolved");
    expect(asked).toEqual([]);
  });
});
