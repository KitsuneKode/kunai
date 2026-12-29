import { expect, test } from "bun:test";

import { chooseSearchLanguage, offerAutomaticSearch } from "@/app/playback/subtitle-prompt";
import { resolveTracksPanelPick } from "@/app/playback/tracks-panel-pick";
import type { Container } from "@/container";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";

import { createTestStateManager } from "../../../helpers/session-state";

function fixture() {
  const stateManager = createTestStateManager();
  let config = {
    ...DEFAULT_CONFIG,
    subtitleAddon: false,
    movieLanguageProfile: { ...DEFAULT_CONFIG.movieLanguageProfile, subtitle: "none" },
  };
  let saves = 0;
  // SAFETY: the picker uses only the real state manager and these config methods.
  const container = {
    stateManager,
    config: {
      getRaw: () => config,
      update: async (patch: Partial<typeof config>) => {
        config = { ...config, ...patch };
      },
      save: async () => {
        saves++;
      },
    },
  } as never as Container;
  return { stateManager, container, read: () => config, saves: () => saves };
}
const title = { id: "tmdb:123", name: "Example", type: "movie" as const };
test("off asks for a language and declining the one-time offer leaves preferences alone", async () => {
  const { container, stateManager, read, saves } = fixture();
  const pending = chooseSearchLanguage(container, "none");
  const picker = stateManager.getState().activeModals.at(-1);
  if (picker?.type !== "subtitle_picker" || !picker.id) throw new Error("no language picker");
  expect(picker.options.some((option) => option.value === "es")).toBeTrue();
  stateManager.dispatch({ type: "RESOLVE_PICKER", id: picker.id, value: "es" });
  expect(await pending).toBe("es");
  const offer = offerAutomaticSearch(container, title, "series", "es");
  const prompt = stateManager.getState().activeModals.at(-1);
  if (prompt?.type !== "subtitle_picker" || !prompt.id) throw new Error("no offer");
  expect(prompt.options[0]?.value).toBe("once");
  stateManager.dispatch({ type: "RESOLVE_PICKER", id: prompt.id, value: "once" });
  await offer;
  await offerAutomaticSearch(container, title, "series", "es");
  expect(saves()).toBe(0);
  expect(read().subtitleAddon).toBeFalse();
  expect(read().movieLanguageProfile.subtitle).toBe("none");
});
test("only an explicit Always choice saves the language and automatic lookup", async () => {
  const { container, stateManager, read, saves } = fixture();
  const offer = offerAutomaticSearch(container, title, "series", "es");
  const prompt = stateManager.getState().activeModals.at(-1);
  if (prompt?.type !== "subtitle_picker" || !prompt.id) throw new Error("no offer");
  expect(saves()).toBe(0);
  stateManager.dispatch({ type: "RESOLVE_PICKER", id: prompt.id, value: "always" });
  await offer;
  expect(saves()).toBe(1);
  expect(read().subtitleAddon).toBeTrue();
  expect(read().movieLanguageProfile.subtitle).toBe("es");
});

test("the actual Tracks action asks for a language, applies the track and offers automatic search only afterwards", async () => {
  const { container, stateManager, read, saves } = fixture();
  const player = {};
  const events: string[] = [];
  const movie = { ...title, externalIds: { imdbId: "tt0102030" } };
  const episode = { season: 1, episode: 1 };
  const url = "https://api.thesubtitledb.org/integrations/stremio/s/picker.vtt";
  stateManager.dispatch({ type: "SELECT_TITLE", title: movie });
  stateManager.dispatch({ type: "SELECT_EPISODE", episode });
  stateManager.dispatch({
    type: "SET_STREAM",
    stream: { url: "https://video.example/a", headers: {}, timestamp: 1 },
  });
  Object.assign(container.config, read());
  Object.assign(container, {
    connectivity: { isOnline: () => true },
    diagnosticsService: { record: () => {} },
    playerControl: {
      getActive: () => player,
      selectCurrentSubtitle: async ({ subtitleUrl }: { subtitleUrl: string }) => {
        events.push("apply");
        return subtitleUrl === url;
      },
    },
  });
  const original = globalThis.fetch;
  const unsubscribe = stateManager.subscribe((state) => {
    const modal = state.activeModals.at(-1);
    if (modal?.type !== "subtitle_picker" || !modal.id) return;
    const id = modal.id;
    const value = modal.options.some((row) => row.value === "es") ? "es" : "once";
    events.push(value);
    queueMicrotask(() => stateManager.dispatch({ type: "RESOLVE_PICKER", id, value }));
  });
  try {
    globalThis.fetch = Object.assign(
      async () => {
        events.push("search");
        return Response.json({ subtitles: [{ lang: "spa", url }] });
      },
      { preconnect: original.preconnect },
    );
    const result = await resolveTracksPanelPick(
      { section: "subtitle", value: "subtitle:search" },
      null,
      {
        container,
        title: movie,
        episode,
        currentProviderId: "fixture",
        resumeSeconds: 0,
        reason: "test",
      },
    );
    expect(events).toEqual(["es", "search", "apply", "once"]);
    expect(result).toMatchObject({ kind: "subtitle-switch", applied: true });
    expect(stateManager.getState().stream?.subtitle).toBe(url);
    expect(saves()).toBe(0);
  } finally {
    unsubscribe();
    globalThis.fetch = original;
  }
});
