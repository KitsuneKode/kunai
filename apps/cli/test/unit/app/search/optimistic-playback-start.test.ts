import { describe, expect, test } from "bun:test";

import {
  announcePlaybackTitleStart,
  resolvePlaybackTitleFromSearchSelection,
} from "@/app/search/optimistic-playback-start";
import type { StateTransition } from "@/domain/session/SessionState";
import type { SearchResult, TitleInfo } from "@/domain/types";

type RecordedAction = {
  type: string;
  status?: string;
  detail?: string | null;
  title?: TitleInfo;
};

function recordTransition(dispatched: RecordedAction[], action: StateTransition): void {
  const recorded: RecordedAction = { type: action.type };
  if (action.type === "SET_PLAYBACK_STATUS") recorded.status = action.status;
  if (action.type === "SET_PLAYBACK_FEEDBACK") recorded.detail = action.detail;
  if (action.type === "SELECT_TITLE") recorded.title = action.title;
  dispatched.push(recorded);
}

const RESULT: SearchResult = {
  id: "1396",
  type: "series",
  title: "Breaking Bad",
  year: "2008",
  overview: "Chemistry teacher",
  posterPath: null,
};

describe("optimistic playback start", () => {
  test("announces title, loading status, and honest metadata work in order", () => {
    const dispatched: RecordedAction[] = [];
    announcePlaybackTitleStart(
      {
        dispatch: (action: StateTransition) => recordTransition(dispatched, action),
      },
      { id: "1396", type: "series", name: "Breaking Bad" },
      null,
    );

    expect(dispatched.map((action) => action.type)).toEqual([
      "SELECT_TITLE",
      "SET_PLAYBACK_STATUS",
      "SET_PLAYBACK_FEEDBACK",
    ]);
    expect(dispatched[1]).toMatchObject({ status: "loading" });
    expect(dispatched[2]).toMatchObject({ detail: "Preparing playback" });
  });

  test("search selection announces before enrichment and replaces it with the enriched title", async () => {
    const dispatched: RecordedAction[] = [];
    let enrichCalls = 0;
    // SAFETY: the resolver only needs the container members stubbed here; the
    // series lane returns before provider-registry use.
    const container = {
      stateManager: {
        getState: () => ({ provider: "vidking" }),
        dispatch: (action: StateTransition) => recordTransition(dispatched, action),
      },
      connectivity: { isOnline: () => true },
      workControl: { beginLaunch: () => {}, endLaunch: () => {} },
      config: {
        animeTitlePreference: "provider",
        animeLanguageProfile: { audio: "original", subtitle: "en" },
      },
      catalogIdentityService: {
        enrich: async () => {
          enrichCalls += 1;
          expect(dispatched.map((action) => action.type)).toEqual([
            "SELECT_TITLE",
            "SET_PLAYBACK_STATUS",
            "SET_PLAYBACK_FEEDBACK",
          ]);
          return {
            graph: { confidence: "low", source: "manual" },
            externalIds: { tmdbId: "1396" },
          };
        },
      },
      providerRegistry: { get: () => undefined },
    } as never;

    const title = await resolvePlaybackTitleFromSearchSelection(
      container,
      RESULT,
      "series",
      new AbortController().signal,
      false,
    );

    expect(enrichCalls).toBe(1);
    expect(title.externalIds?.tmdbId).toBe("1396");
    const selectedTitles = dispatched.filter((action) => action.type === "SELECT_TITLE");
    expect(selectedTitles).toHaveLength(2);
    expect(selectedTitles[0]?.title?.externalIds).toBeUndefined();
    expect(selectedTitles[1]?.title?.externalIds?.tmdbId).toBe("1396");
  });

  test("identity failure clears the optimistic loading session", async () => {
    const dispatched: RecordedAction[] = [];
    // SAFETY: the anime lane only reads providerRegistry before failing; the
    // state manager stub records the cleanup transition.
    const container = {
      stateManager: {
        getState: () => ({ provider: "allanime" }),
        dispatch: (action: StateTransition) => recordTransition(dispatched, action),
      },
      connectivity: { isOnline: () => true },
      workControl: { beginLaunch: () => {}, endLaunch: () => {} },
      config: {
        animeTitlePreference: "provider",
        animeLanguageProfile: { audio: "original", subtitle: "en" },
      },
      catalogIdentityService: {
        enrich: async () => ({ graph: { confidence: "low", source: "manual" } }),
      },
      providerRegistry: {
        get: () => {
          throw new Error("registry unavailable");
        },
      },
    } as never;

    await expect(
      resolvePlaybackTitleFromSearchSelection(
        container,
        RESULT,
        "anime",
        new AbortController().signal,
        false,
      ),
    ).rejects.toThrow("registry unavailable");
    expect(dispatched.at(-1)?.type).toBe("RESET_CONTENT");
  });
});
