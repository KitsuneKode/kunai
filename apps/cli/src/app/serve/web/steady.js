// Notices a video that stopped by itself. Browsers only say that they are waiting,
// and some say nothing, so what counts is whether the clock of the video moves.

/** A short wait is not worth words. */
const SAY_AFTER = 3;
/** Longer than a jump into a big piece takes on a slow line. */
const HELP_AFTER = 20;

/**
 * Call it about once a second. It counts calls and not time, because a phone
 * stops the page while it is asleep.
 *
 * @param {Pick<HTMLVideoElement, "currentTime" | "readyState">} video
 * @param {{ waiting: () => void, moving: () => void, stuck: () => void }} tell
 */
export function steady(video, { waiting, moving, stuck }) {
  let last = -1;
  let still = 0;
  return (/** @type {boolean} */ shouldPlay) => {
    const moved = video.readyState > 0 && video.currentTime !== last;
    last = video.currentTime;
    if (moved || !shouldPlay) {
      if (still >= SAY_AFTER) moving();
      still = 0;
      return;
    }
    still += 1;
    if (still === SAY_AFTER) waiting();
    if (still < HELP_AFTER) return;
    still = 0;
    stuck();
  };
}
