import {
  encodePlaybackTargetShortCode,
  encodePlaybackTargetWebUrl,
  KUNAI_WEB_SHARE_ORIGIN,
  type PlaybackTargetRef,
} from "@kunai/types";

/** Sintel is an open film, so the home page may show it and link to it. */
export const SINTEL_SECONDS = 750;

/** The second each still in `/demo/sintel-frames.webp` was taken at, left to right, top to bottom. */
export const SINTEL_FRAMES: readonly number[] = Array.from({ length: 16 }, (_, i) => 66 + i * 44);

/** The same link Kunai copies when you share this film at this second. */
export function sintelLink(seconds: number): string {
  const ref: PlaybackTargetRef = {
    anchor: { by: "catalog", ns: "tmdb", id: "45745" },
    kind: "movie",
    title: "Sintel",
    startSeconds: seconds,
  };
  const code = encodePlaybackTargetShortCode(ref);
  return code ? `${KUNAI_WEB_SHARE_ORIGIN}/w/${code}` : encodePlaybackTargetWebUrl(ref);
}
