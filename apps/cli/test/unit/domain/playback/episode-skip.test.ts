import { describe, expect, test } from "bun:test";

import type { EpisodeMarks, MarkedEpisode } from "@/domain/media/episode-marks";
import {
  liveEpisodeAvailability,
  skipInAvailability,
  type EpisodeSkipInputs,
} from "@/domain/playback/episode-skip";
import {
  toEpisodeNavigationState,
  type EpisodeAvailability,
} from "@/domain/playback/playback-policy";

const NOW = Date.parse("2026-06-01T00:00:00Z");
const BOTH = { filler: true, recap: true };
const OFF = { filler: false, recap: false };
const find = (at: { season: number; episode: number }) => ({ ...at });

/** "..FFr" is two plain episodes, two filler ones and a recap. */
function marks(run: string, airDate = "2020-01-01"): EpisodeMarks {
  const words = { F: "filler", r: "recap" } as const;
  return {
    whole: true,
    episodes: [...run].map((letter, index): MarkedEpisode => {
      const at = { season: 1, episode: index + 1, airDate };
      return letter === "F" || letter === "r" ? { ...at, mark: words[letter] } : at;
    }),
  };
}

function after(episode: number, last: number): EpisodeAvailability {
  return {
    previousEpisode: episode > 1 ? { season: 1, episode: episode - 1 } : null,
    nextEpisode: episode < last ? { season: 1, episode: episode + 1 } : null,
    nextSeasonEpisode: null,
    upcomingNext: null,
    animeNextReleaseUnknown: false,
    tmdbUnavailable: false,
  };
}

const inputs = (over: Partial<EpisodeSkipInputs>): EpisodeSkipInputs => ({
  marks: null,
  rules: BOTH,
  now: NOW,
  ...over,
});

describe("Next with the skip settings", () => {
  test("goes past filler and says how many, and the first one stays reachable", () => {
    const raw = after(1, 6);
    const next = skipInAvailability(raw, inputs({ marks: marks(".FFF..") }), find);
    const shown = toEpisodeNavigationState("series", next, { isAnime: true });
    expect(next.nextEpisode).toEqual({ season: 1, episode: 5 });
    expect(shown.skipNote).toBe("Skips 3 filler episodes");
    expect(shown.skipped).toMatchObject({
      first: { season: 1, episode: 2 },
      landsOn: { season: 1, episode: 5 },
      note: "Skipped 3 filler episodes",
    });
    expect(next.previousEpisode).toEqual(raw.previousEpisode);
  });

  test("off, it only says that the next one is filler", () => {
    const next = skipInAvailability(after(1, 3), inputs({ marks: marks(".F."), rules: OFF }), find);
    expect(next.nextEpisode).toEqual({ season: 1, episode: 2 });
    expect(next.nextMark).toBe("filler");
    expect(next.skipped).toBeUndefined();
  });

  test("each setting leaves out only its own kind", () => {
    const list = marks(".rF.");
    const recap = { filler: false, recap: true };
    expect(
      skipInAvailability(after(1, 4), inputs({ marks: list, rules: recap }), find).nextEpisode,
    ).toEqual({ season: 1, episode: 3 });
  });

  test("stops at the last episode that is out, and says what is left", () => {
    const next = skipInAvailability(after(1, 3), inputs({ marks: marks(".FF") }), find);
    const shown = toEpisodeNavigationState("series", next, { isAnime: true });
    expect(next.nextEpisode).toBeNull();
    expect(shown.hasNext).toBe(false);
    expect(shown.nextUnavailableReason).toBe("Only filler episodes are left.");
    expect(shown.skipped?.first).toEqual({ season: 1, episode: 2 });
  });

  test("never lands on an episode the source does not have", () => {
    const has = (at: { season: number; episode: number }) => (at.episode <= 3 ? find(at) : null);
    const next = skipInAvailability(after(1, 3), inputs({ marks: marks(".FF.") }), has);
    expect(next.nextEpisode).toBeNull();
  });

  test("marks that arrive while the episode plays move Next", () => {
    let known: EpisodeMarks | null = null;
    const live = liveEpisodeAvailability(after(1, 4), () => inputs({ marks: known }), find);
    expect(live.nextEpisode).toEqual({ season: 1, episode: 2 });
    known = marks(".FF.");
    expect(live.nextEpisode).toEqual({ season: 1, episode: 4 });
    expect(live.skipped).toHaveLength(2);
  });
});
