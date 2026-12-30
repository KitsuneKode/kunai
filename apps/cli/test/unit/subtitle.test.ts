import { afterEach, describe, expect, mock, test } from "bun:test";

import {
  fetchSubtitlesFromWyzie,
  langMatches,
  mergeSubtitleTracks,
  parseWyzieSubtitleList,
  rankSubtitleCandidates,
  resolveSubtitlesByTmdbId,
  selectAutomaticSubtitle,
  selectSubtitle,
  type SubtitleEntry,
} from "@/subtitle";

const ARABIC = {
  id: "ar",
  url: "https://sub.wyzie.io/c/demo/id/ar?format=srt",
  language: "ar",
  display: "Arabic",
  release: "Demo",
};

const ENGLISH = {
  id: "en",
  url: "https://sub.wyzie.io/c/demo/id/en?format=srt",
  language: "en",
  display: "English",
  release: "Demo",
};

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  mock.restore();
});

describe("parseWyzieSubtitleList", () => {
  test("accepts both array payloads and wrapped result objects", () => {
    const entry = {
      id: "1",
      url: "https://sub.wyzie.io/c/demo/id/1?format=srt",
      language: "en",
      display: "English",
      release: "Demo.S01E01",
      sourceKind: "external" as const,
      sourceName: "opensubtitles",
      isHearingImpaired: false,
    };

    expect(parseWyzieSubtitleList([entry])).toEqual([entry]);
    expect(parseWyzieSubtitleList({ subtitles: [entry] })).toEqual([entry]);
    expect(parseWyzieSubtitleList({ tracks: [entry] })).toEqual([entry]);
    expect(parseWyzieSubtitleList({ results: [entry] })).toEqual([entry]);
  });

  test("normalizes wyzie source metadata for subtitle ranking", () => {
    const [entry] = parseWyzieSubtitleList([
      {
        id: "1",
        url: "https://sub.wyzie.io/c/demo/id/1?format=srt",
        language: "en",
        display: "English SDH",
        release: "Demo.S01E01",
        source: "OpenSubtitles",
      },
    ]);

    expect(entry).toMatchObject({
      sourceKind: "external",
      sourceName: "opensubtitles",
      isHearingImpaired: true,
    });
  });
});

describe("langMatches", () => {
  test.each([
    ["eng", "en"],
    ["fra", "fr"],
    ["fre", "fr"],
    ["en-US", "en"],
    ["English", "en"],
  ] as const)("normalizes %s to match preferred %s", (entryLang, preferred) => {
    expect(langMatches(entryLang, preferred)).toBe(true);
  });

  test("does not match unrelated languages", () => {
    expect(langMatches("ara", "en")).toBe(false);
    expect(langMatches("ar", "fr")).toBe(false);
  });
});

describe("selectAutomaticSubtitle", () => {
  test.each([
    ["eng", "en"],
    ["en", "eng"],
    ["fra", "fr"],
    ["fre", "fr"],
    ["deu", "de"],
    ["ger", "de"],
    ["por", "pt-BR"],
  ])("selects a %s track for the %s preference without fallback", (language, preference) => {
    const track = { url: "https://cdn.example/selected.vtt", language };
    expect(selectAutomaticSubtitle([ARABIC, track], preference, { fallbackLang: null })).toBe(
      track,
    );
  });

  test("automatic selection rejects unrelated languages", () => {
    expect(selectAutomaticSubtitle([ARABIC], "fr")).toBeNull();
  });

  test("English fallback remains allowed", () => {
    expect(selectAutomaticSubtitle([ARABIC, ENGLISH], "fr")?.language).toBe("en");
  });

  test("prefers the configured language over English fallback", () => {
    expect(selectAutomaticSubtitle([ARABIC, ENGLISH], "ar")?.language).toBe("ar");
  });

  test("null fallbackLang disables English fallback", () => {
    expect(selectAutomaticSubtitle([ENGLISH], "fr", { fallbackLang: null })).toBeNull();
  });
});

describe("selectSubtitle", () => {
  test("prefers the requested language, then English fallback", () => {
    const english = {
      id: "en",
      url: "https://sub.wyzie.io/c/demo/id/en?format=srt",
      language: "English",
      display: "English",
      release: "Demo",
    };
    const arabic = {
      id: "ar",
      url: "https://sub.wyzie.io/c/demo/id/ar?format=srt",
      language: "ar",
      display: "Arabic",
      release: "Demo",
    };

    expect(selectSubtitle([english, arabic], "ar")?.url).toBe(arabic.url);
    expect(selectSubtitle([english], "fr")?.url).toBe(english.url);
  });

  test("matches configured language against display-style labels like English SDH", () => {
    const entry = {
      id: "en-sdh",
      url: "https://sub.wyzie.io/c/demo/id/en-sdh?format=srt",
      language: "und",
      display: "English SDH",
      release: "Demo",
    };

    expect(selectSubtitle([entry], "en")?.url).toBe(entry.url);
  });

  test("prefers built-in subtitles over external subtitles for the same language", () => {
    const builtIn = {
      id: "embedded-en",
      url: "https://sub.provider/en.vtt",
      language: "en",
      display: "English",
      release: "Demo",
      sourceKind: "embedded" as const,
      sourceName: "vidking",
    };
    const external = {
      id: "external-en",
      url: "https://sub.wyzie.io/c/demo/id/en?format=srt",
      language: "en",
      display: "English SDH",
      release: "Demo",
      sourceKind: "external" as const,
      sourceName: "opensubtitles",
      isHearingImpaired: true,
      downloadCount: 999,
    };

    expect(selectSubtitle([external, builtIn], "en")?.url).toBe(builtIn.url);
  });

  test("exposes ranking reasons for source-first subtitle diagnostics", () => {
    const ranked = rankSubtitleCandidates(
      [
        {
          url: "https://sub.wyzie.io/external-en.srt",
          language: "en",
          display: "English SDH",
          sourceKind: "external",
          isHearingImpaired: true,
          downloadCount: 5000,
        },
        {
          url: "https://provider.example/source-en.vtt",
          language: "en",
          display: "English",
          sourceKind: "embedded",
          sourceName: "provider",
        },
      ],
      { preferredLang: "en" },
    );

    expect(ranked[0]?.entry.url).toBe("https://provider.example/source-en.vtt");
    expect(ranked[0]?.reasons).toContain("source-subtitle");
    expect(ranked[0]?.reasons).toContain("non-sdh");
  });
});

describe("mergeSubtitleTracks", () => {
  test("dedupes equivalent subtitle URLs before playback inventory is built", () => {
    // Token churn only merges within one language: identity is the
    // query-stripped URL *and* the language (see subtitle-track-identity.ts).
    expect(
      mergeSubtitleTracks(
        [{ url: "https://sub.example/en.vtt?q=provider#one", language: "en", display: "English" }],
        [
          {
            url: "https://sub.example/en.vtt?q=wyzie#two",
            language: "en",
            display: "English duplicate",
          },
          { url: "https://sub.example/fr.vtt?q=wyzie", language: "fr", display: "French" },
        ],
      ),
    ).toEqual([
      {
        url: "https://sub.example/en.vtt?q=wyzie#two",
        language: "en",
        display: "English duplicate",
      },
      { url: "https://sub.example/fr.vtt?q=wyzie", language: "fr", display: "French" },
    ]);
  });

  const YOUTUBE_EN = {
    url: "https://www.youtube.com/api/timedtext?v=abc&lang=en",
    language: "en",
    display: "English",
  };
  const YOUTUBE_FR = {
    url: "https://www.youtube.com/api/timedtext?v=abc&lang=fr",
    language: "fr",
    display: "French",
  };

  test("keeps tracks that differ only by query when their languages differ", () => {
    expect(mergeSubtitleTracks([YOUTUBE_EN, YOUTUBE_FR], []).map((t) => t.language)).toEqual([
      "en",
      "fr",
    ]);
    expect(mergeSubtitleTracks([YOUTUBE_EN], [YOUTUBE_FR]).map((t) => t.language)).toEqual([
      "en",
      "fr",
    ]);
  });

  test("still merges a re-signed copy of the same file in the same language", () => {
    expect(
      mergeSubtitleTracks<SubtitleEntry>(
        [{ url: "https://cdn.example/en.vtt?token=old", language: "en", display: "English" }],
        [{ url: "https://cdn.example/en.vtt?token=new", language: "EN", release: "Web" }],
      ),
    ).toEqual([
      {
        url: "https://cdn.example/en.vtt?token=new",
        language: "EN",
        release: "Web",
        display: "English",
      },
    ]);
  });

  test("keeps query-distinct tracks apart when a language cannot be told", () => {
    // An extra row is harmless; collapsing two unlabeled languages is not.
    expect(
      mergeSubtitleTracks(
        [{ url: "https://www.youtube.com/api/timedtext?v=abc&lang=yue" }],
        [
          { url: "https://www.youtube.com/api/timedtext?v=abc&lang=fil" },
          { url: "https://www.youtube.com/api/timedtext?v=abc&lang=fil" },
        ],
      ).map((track) => track.url),
    ).toEqual([
      "https://www.youtube.com/api/timedtext?v=abc&lang=yue",
      "https://www.youtube.com/api/timedtext?v=abc&lang=fil",
    ]);
  });

  test("selection picks the preferred language from a merged query-distinct inventory", () => {
    // French preferred, English fallback: both pass the language filter, so the
    // ranking dedupe used to fold French into English and pick the fallback.
    const merged = mergeSubtitleTracks([YOUTUBE_EN], [YOUTUBE_FR]);
    expect(selectAutomaticSubtitle(merged, "fr")?.url).toBe(YOUTUBE_FR.url);
    expect(selectSubtitle([YOUTUBE_EN, YOUTUBE_FR], "fr")?.url).toBe(YOUTUBE_FR.url);
    expect(rankSubtitleCandidates([YOUTUBE_EN, YOUTUBE_FR], { preferredLang: "fr" })).toHaveLength(
      2,
    );
  });
});

describe("fetchSubtitlesFromWyzie", () => {
  test("replays observed wyzie requests and picks the requested language", async () => {
    const captured: { url?: string; headers?: RequestInit["headers"] } = {};
    globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
      captured.url = String(input);
      captured.headers = init?.headers;
      return new Response(
        JSON.stringify([
          {
            id: "1",
            url: "https://sub.wyzie.io/c/demo/id/1?format=srt",
            language: "en",
            display: "English",
            release: "Demo",
          },
          {
            id: "2",
            url: "https://sub.wyzie.io/c/demo/id/2?format=srt",
            language: "ar",
            display: "Arabic",
            release: "Demo",
          },
        ]),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      );
    }) as unknown as typeof fetch;

    const result = await fetchSubtitlesFromWyzie(
      "https://sub.wyzie.io/search?id=127529&key=wyzie-secret&season=1&episode=2",
      "ar",
      { referer: "https://www.vidking.net/embed/tv/127529/1/2" },
    );

    expect(captured.url).toContain("sub.wyzie.io/search");
    expect(result.failed).toBe(false);
    expect(result.list).toHaveLength(2);
    expect(result.selected).toBe("https://sub.wyzie.io/c/demo/id/2?format=srt");
  });

  test("leaves a rate-limited Wyzie response alone", async () => {
    const saved = globalThis.fetch;
    let requests = 0;
    try {
      globalThis.fetch = Object.assign(
        async () => {
          requests++;
          return new Response(null, { status: 429 });
        },
        { preconnect: saved.preconnect },
      );
      const result = await fetchSubtitlesFromWyzie("https://sub.wyzie.io/search", "en");
      expect(result.failed).toBeTrue();
      expect(requests).toBe(1);
    } finally {
      globalThis.fetch = saved;
    }
  });

  test("aborts on playback-iteration cancellation without retrying", async () => {
    let attempts = 0;
    const controller = new AbortController();
    globalThis.fetch = mock(async () => {
      attempts += 1;
      controller.abort();
      throw new DOMException("The operation was aborted.", "AbortError");
    }) as unknown as typeof fetch;

    const result = await fetchSubtitlesFromWyzie(
      "https://sub.wyzie.io/search?id=209867&key=wyzie-secret&season=1&episode=1",
      "en",
      undefined,
      { signal: controller.signal },
    );

    expect(attempts).toBe(1);
    expect(result.list).toEqual([]);
    expect(result.selected).toBeNull();
    expect(result.outcome).toBe("cancelled");
  });
});

describe("resolveSubtitlesByTmdbId", () => {
  test("builds the active wyzie series query with season and episode data", async () => {
    let requestedUrl = "";
    globalThis.fetch = mock(async (input: string | URL | Request) => {
      requestedUrl = String(input);
      return new Response(
        JSON.stringify([
          {
            id: "99",
            url: "https://sub.wyzie.io/c/demo/id/99?format=srt",
            language: "en",
            display: "English",
            release: "Bloodhounds.S01E02",
          },
        ]),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      );
    }) as unknown as typeof fetch;

    const result = await resolveSubtitlesByTmdbId({
      tmdbId: "127529",
      type: "series",
      season: 1,
      episode: 2,
      preferredLang: "en",
      apiKey: "wyzie-user-key",
    });

    expect(requestedUrl).toContain("id=127529");
    expect(requestedUrl).toContain("key=wyzie-user-key");
    expect(requestedUrl).toContain("season=1");
    expect(requestedUrl).toContain("episode=2");
    expect(requestedUrl).toContain("language=en");
    expect(result.failed).toBe(false);
    expect(result.selected).toBe("https://sub.wyzie.io/c/demo/id/99?format=srt");
  });

  test("skips the request entirely when the user has configured no key", async () => {
    // Kunai ships no Wyzie key. Without one there is nothing to authenticate
    // with, so the lookup must not spend a request that can only be rejected —
    // and must report `no-key` rather than a generic failure, so callers can
    // tell "not set up" apart from "the service is down".
    let called = false;
    globalThis.fetch = mock(async () => {
      called = true;
      return new Response("[]", { status: 200 });
    }) as unknown as typeof fetch;

    const result = await resolveSubtitlesByTmdbId({
      tmdbId: "127529",
      type: "movie",
      preferredLang: "en",
      apiKey: "   ",
    });

    expect(called).toBe(false);
    expect(result.outcome).toBe("no-key");
    expect(result.failed).toBe(false);
    expect(result.list).toEqual([]);
  });
});

test("a release title or label cannot override a known subtitle language", () => {
  const french = {
    language: "fr",
    release: "Spanish Movie.S02E04",
    url: "https://subs.example/fr.vtt",
  };
  expect(selectAutomaticSubtitle([french], "es", { fallbackLang: null })).toBeNull();
  expect(
    selectAutomaticSubtitle([{ ...french, display: "Spanish" }], "es", { fallbackLang: null }),
  ).toBeNull();
});
