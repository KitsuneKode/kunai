/**
 * How a decoded share ref is described to a human.
 *
 * Shared by the `/w/[code]` landing page and its social card so a link's
 * unfurl and its page cannot disagree about what was shared. Keep this pure —
 * the social card renders inside `ImageResponse`, which has no DOM and no
 * network.
 */

import type { PlaybackTargetRef } from "@kunai/types";

/** The title to show, falling back through the anchor when the ref carries no title. */
export function titleFor(ref: PlaybackTargetRef): string {
  if (ref.title) return ref.title;
  if (ref.anchor.by === "catalog") return `${ref.anchor.ns.toUpperCase()} ${ref.anchor.id}`;
  return ref.anchor.query;
}

/** Where in the work the share points — season/episode, absolute episode, or the kind. */
export function positionFor(ref: PlaybackTargetRef): string {
  if (ref.season !== undefined && ref.episode !== undefined) {
    return `Season ${ref.season} · Episode ${ref.episode}`;
  }
  if (ref.absoluteEpisode !== undefined) return `Episode ${ref.absoluteEpisode}`;
  return ref.kind === "movie" ? "Film" : ref.kind === "video" ? "Video" : "Series";
}

/**
 * The second the link opens at, or nothing when it does not name one.
 *
 * Zero is named on purpose: such a link starts over, where a link without a
 * time picks up from the reader's own history.
 */
export function startFor(ref: PlaybackTargetRef): string | null {
  if (ref.startSeconds === undefined) return null;
  const seconds = Math.floor(ref.startSeconds);
  if (seconds <= 0) return "from the start";
  const pad = (value: number) => String(value).padStart(2, "0");
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return `from ${h > 0 ? `${h}:${pad(m)}` : m}:${pad(s)}`;
}
