import { isPlaybackSessionActive, type SessionState } from "@/domain/session/SessionState";

import type { NotificationQueueItem } from "../notification-queue";
import { playSound } from "./sounds";

/**
 * One soft note when a finished download comes on screen. A batch shares one
 * notice, so it shares one note, and nothing is ever played over a video.
 */
export function soundForNotice(
  before: NotificationQueueItem | null,
  now: NotificationQueueItem | null,
  playback: SessionState["playbackStatus"],
): void {
  if (now?.kind !== "download-complete" || now.dedupKey === before?.dedupKey) return;
  if (!isPlaybackSessionActive(playback)) playSound("ready");
}
