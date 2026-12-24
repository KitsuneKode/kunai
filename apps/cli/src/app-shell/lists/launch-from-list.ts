// Play something picked from a list, wherever the list was opened
//
// The list can sit over search, over a title that is playing, or over nothing.
// The launch goes to whichever screen can take it; while something plays, that
// stops and the pick takes over.

import {
  applyDownloadJobSessionRouting,
  buildOfflinePlaybackLaunch,
} from "@/app/offline/offline-playback-launch";
import {
  applyMediaItemSessionRouting,
  playbackIntentFromMediaItem,
} from "@/app/playback/notification-media-session";
import type { Container } from "@/container";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import type { LocalTitleEntry } from "@/domain/palette/local-title-index";
import { isPlaybackSessionActive } from "@/domain/session/SessionState";

import { cancelAllRootOverlays } from "../cancel-root-overlay";
import {
  launchPaletteTitle,
  resolvePaletteTitleLaunch,
  type PaletteTitleLaunch,
} from "../palette-title-launch";
import { forceCloseRootContent, getRootContentSession } from "../root-content-state";
import {
  hasPendingRootLibraryPlaybackLaunch,
  resolveRootLibraryPlaybackLaunch,
} from "../root-library-playback-bridge";
import { stageNotificationDetailsItem } from "../root-overlay-bridge";
import {
  alignSessionForQueueLaunch,
  claimQueuePlaybackLaunch,
  episodeInfoFromQueuePlaybackLaunch,
  hasPendingRootQueueSelection,
  resolveRootQueueSelection,
  titleInfoFromQueuePlaybackLaunch,
} from "../root-queue-bridge";
import type { PlaybackShellResult } from "../types";

export function isPlaying(container: Container): boolean {
  return isPlaybackSessionActive(container.stateManager.getState().playbackStatus);
}

/** Something played and its after-screen is still up. */
export function isAfterPlaying(): boolean {
  return getRootContentSession()?.kind === "post-playback";
}

export function closeLists(container: Container): void {
  const { stateManager } = container;
  cancelAllRootOverlays(stateManager.getState().activeModals, stateManager);
}

export function closeListsAndLaunch(container: Container, launch: PaletteTitleLaunch): void {
  closeLists(container);
  launchPaletteTitle(container, launch);
}

export async function playFromList(container: Container, entry: LocalTitleEntry): Promise<void> {
  const launch = await resolvePaletteTitleLaunch(container, entry);
  if (!launch) throw new Error(`${entry.title} could not be opened. Try it from search.`);
  closeListsAndLaunch(container, launch);
}

/** Play this very episode, or this film, with no question about where to start. */
export function playExactly(container: Container, item: MediaItemIdentity): void {
  applyMediaItemSessionRouting(container, item);
  closeListsAndLaunch(container, playbackIntentFromMediaItem(item));
}

/** Play the file on this machine. Works with no connection at all. */
export async function playDownload(container: Container, jobId: string): Promise<void> {
  const playable = await container.offlineLibraryService.getPlayableSource(jobId);
  if (playable.status !== "ready") throw new Error("That file is gone. Download it again.");
  const launch = buildOfflinePlaybackLaunch(playable.job);
  applyDownloadJobSessionRouting(container, playable.job);
  if (!isPlaying(container) && hasPendingRootLibraryPlaybackLaunch()) {
    resolveRootLibraryPlaybackLaunch(launch);
    closeLists(container);
    return;
  }
  closeListsAndLaunch(container, launch);
}

/** Start exactly this Up Next row. It leaves the list once it really plays. */
export function playQueueRow(container: Container, queueEntryId: string): void {
  const playing = isPlaying(container);
  const awaited = hasPendingRootQueueSelection();
  if (!playing && !awaited && isAfterPlaying()) {
    // The after-play screen claims the row itself; claiming it here would make that fail.
    closeLists(container);
    forceCloseRootContent<PlaybackShellResult>({ type: "play-queue-entry", queueEntryId });
    return;
  }
  const launch = claimQueuePlaybackLaunch(container.queueService, queueEntryId);
  if (!launch) throw new Error("That one is already starting. Pick another.");
  if (!playing && awaited) {
    resolveRootQueueSelection(launch);
    closeLists(container);
    return;
  }
  alignSessionForQueueLaunch(container, launch);
  closeListsAndLaunch(container, {
    title: titleInfoFromQueuePlaybackLaunch(launch),
    episode: episodeInfoFromQueuePlaybackLaunch(launch),
  });
}

/** The same from home, which has no list to say why it could not. */
export function pickQueuedTitle(container: Container, queueEntryId: string): void {
  try {
    playQueueRow(container, queueEntryId);
  } catch (error) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: error instanceof Error ? error.message : "That one could not start.",
    });
  }
}

/** Details belong to the search screen, so not over something that plays or just did. */
export function canOpenDetails(container: Container): boolean {
  return !isPlaying(container) && !isAfterPlaying();
}

export function openDetailsFromList(container: Container, item: MediaItemIdentity): void {
  stageNotificationDetailsItem(item);
  closeLists(container);
}
