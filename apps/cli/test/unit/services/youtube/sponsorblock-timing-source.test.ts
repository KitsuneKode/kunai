import { afterEach, describe, expect, test } from "bun:test";

import { findActivePlaybackSkip, playbackSkipConfig } from "@/infra/player/playback-skip";
import { createVlcSkipTracker } from "@/infra/player/vlc/vlc-auto-skip";
import { buildChapterSegmentsFromTiming, buildFfmetadataChaptersFromTiming } from "@/infra/timing";
import {
  clearSponsorBlockCache,
  fetchSponsorBlockSegments,
  parseSponsorBlockCategories,
  sponsorBlockHashPrefix,
  SponsorBlockTimingSource,
} from "@/services/youtube/SponsorBlockTimingSource";
import { configureYoutubeProvider } from "@kunai/providers/youtube";

afterEach(() => {
  clearSponsorBlockCache();
  configureYoutubeProvider({});
});

describe("SponsorBlockTimingSource", () => {
  test("parses categories and treats blank or off as disabled", () => {
    expect(parseSponsorBlockCategories(undefined)).toEqual([]);
    expect(parseSponsorBlockCategories("")).toEqual([]);
    expect(parseSponsorBlockCategories("off, none")).toEqual([]);
    expect(parseSponsorBlockCategories("sponsor, intro, unknown, sponsor")).toEqual([
      "sponsor",
      "intro",
    ]);
    expect(parseSponsorBlockCategories("all")).toContain("outro");
    const withoutFiller = parseSponsorBlockCategories("-filler, all");
    expect(withoutFiller).toHaveLength(7);
    expect(withoutFiller).not.toContain("filler");
  });

  test("queries by 4-char SHA-256 hash prefix, matches exact videoID, and deduplicates overlaps", async () => {
    const videoId = "aircAruvnKk";
    const expectedPrefix = sponsorBlockHashPrefix(videoId);
    const seenUrls: string[] = [];

    const fetchImpl = async (url: string) => {
      seenUrls.push(url);
      return Response.json([
        {
          videoID: "other123456",
          segments: [{ category: "sponsor", segment: [1, 10] }],
        },
        {
          videoID: videoId,
          segments: [
            { category: "sponsor", segment: [30, 50] },
            { category: "sponsor", segment: [45, 60] },
            { category: "outro", segment: [180, 200] },
            { category: "intro", segment: [50, 40] }, // inverted — rejected
          ],
        },
      ]);
    };

    const result = await fetchSponsorBlockSegments(videoId, ["sponsor", "outro"], {
      fetchImpl,
      now: () => 1_000,
    });

    expect(seenUrls).toHaveLength(1);
    expect(seenUrls[0]).toContain(`/api/skipSegments/${expectedPrefix}?categories=`);
    expect(seenUrls[0]).not.toContain(videoId);
    expect(result.segments).toEqual([
      { startMs: 30_000, endMs: 60_000, label: "Sponsor" },
      { startMs: 180_000, endMs: 200_000, label: "Outro" },
    ]);

    // Second lookup within TTL hits cache without another fetch.
    const cached = await fetchSponsorBlockSegments(videoId, ["sponsor", "outro"], {
      fetchImpl,
      now: () => 2_000,
    });
    expect(seenUrls).toHaveLength(1);
    expect(cached.segments).toEqual(result.segments);
  });

  test("stays off when sponsorblockRemove is unset", () => {
    configureYoutubeProvider({});
    expect(
      SponsorBlockTimingSource.canHandle(
        { id: "youtube:aircAruvnKk", type: "movie", name: "Test" },
        "movie",
      ),
    ).toBe(false);

    configureYoutubeProvider({ sponsorblockRemove: "sponsor,outro" });
    expect(
      SponsorBlockTimingSource.canHandle(
        { id: "youtube:aircAruvnKk", type: "movie", name: "Test" },
        "movie",
      ),
    ).toBe(true);
  });

  test("drives both mpv and VLC skip logic and preserves creator chapters without touching credits", () => {
    const timing = {
      tmdbId: "youtube:aircAruvnKk",
      type: "movie" as const,
      intro: [],
      recap: [],
      credits: [],
      preview: [],
      sponsor: [{ startMs: 30_000, endMs: 55_000, label: "Sponsor" }],
      chapters: [
        { startMs: 0, endMs: 60_000, title: "Intro=Part;1" },
        { startMs: 60_000, endMs: 180_000, title: "Main topic" },
      ],
    };

    const mpvSkip = findActivePlaybackSkip(
      timing,
      35,
      playbackSkipConfig({ autoSkipEnabled: true }),
    );
    expect(mpvSkip).toMatchObject({ kind: "sponsor", startSeconds: 30, endSeconds: 55 });
    expect(
      findActivePlaybackSkip(timing, 35, playbackSkipConfig({ autoSkipEnabled: false })),
    ).toBeNull();

    const vlc = createVlcSkipTracker({ timing, autoSkipEnabled: true });
    expect(vlc.observe(31).kind).toBe("soon");
    expect(vlc.observe(35).kind).toBe("now");

    const chapters = buildChapterSegmentsFromTiming(timing);
    expect(chapters.map((c) => c.title)).toEqual([
      "Intro=Part;1",
      "Sponsor",
      "Intro=Part;1",
      "Main topic",
    ]);
    const ffmeta = buildFfmetadataChaptersFromTiming(timing);
    expect(ffmeta).toContain("title=Intro\\=Part\\;1");
  });
});
