// Optimistic playback start for search selections.
//
// Enter can be followed by provider-native mapping and catalog identity work.
// Those are correctness work, not a reason to leave the terminal visually idle:
// announce the title we already have, then replace it with the enriched title
// when the slow identity work lands. If that work fails, clear the optimistic
// session rather than leaving a loading shell for playback that never started.

import { titleInfoFromSearchResult, videoMetaFromSearchResult } from "@/app/bootstrap/title-info";
import { mapAnimeDiscoveryResultToProviderNative } from "@/app/discover/anime-provider-mapping";
import { chooseSearchResultTitle } from "@/app/search/browse-option-mappers";
import { enrichSelectedTitleIdentity } from "@/app/search/enrich-selected-title";
import type { Container } from "@/container";
import type { SessionStateManager } from "@/domain/session/SessionStateManager";
import type { SearchResult, ShellMode, TitleInfo, VideoMeta } from "@/domain/types";

export function announcePlaybackTitleStart(
  stateManager: Pick<SessionStateManager, "dispatch">,
  title: TitleInfo,
  videoMeta: VideoMeta | null,
): void {
  stateManager.dispatch({ type: "SELECT_TITLE", title, videoMeta });
  stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "loading" });
  stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    detail: "Preparing playback",
    note: "Loading details…",
  });
}

export async function resolvePlaybackTitleFromSearchSelection(
  container: Pick<
    Container,
    | "stateManager"
    | "catalogIdentityService"
    | "config"
    | "providerRegistry"
    | "workControl"
    | "connectivity"
  >,
  originalSelected: SearchResult,
  selectionMode: ShellMode,
  signal: AbortSignal,
  deferAnimeProviderMapping: boolean,
  forceStartingMenu = false,
): Promise<TitleInfo> {
  const { stateManager, config, workControl } = container;
  workControl.beginLaunch();
  const optimisticTitle = titleInfoFromSearchResult(
    originalSelected,
    chooseSearchResultTitle(originalSelected, config.animeTitlePreference),
  );
  const initial = forceStartingMenu
    ? { ...optimisticTitle, forceStartingMenu: true }
    : optimisticTitle;
  announcePlaybackTitleStart(stateManager, initial, videoMetaFromSearchResult(originalSelected));

  if (!container.connectivity.isOnline()) return initial;

  try {
    const selected = deferAnimeProviderMapping
      ? originalSelected
      : await mapAnimeDiscoveryResultToProviderNative(originalSelected, {
          mode: selectionMode,
          providerId: stateManager.getState().provider,
          animeLanguageProfile: config.animeLanguageProfile,
          providerRegistry: container.providerRegistry,
          signal,
        });
    const enriched = await enrichSelectedTitleIdentity(
      container.catalogIdentityService,
      titleInfoFromSearchResult(
        selected,
        chooseSearchResultTitle(selected, config.animeTitlePreference),
      ),
      selectionMode,
      signal,
    );
    const title = forceStartingMenu ? { ...enriched, forceStartingMenu: true } : enriched;
    announcePlaybackTitleStart(stateManager, title, videoMetaFromSearchResult(selected));
    return title;
  } catch (error) {
    workControl.endLaunch();
    stateManager.dispatch({ type: "RESET_CONTENT" });
    throw error;
  }
}
