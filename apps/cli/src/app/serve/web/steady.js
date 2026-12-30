// WebKit can report playing without advancing past the very first frame.
// A suspended page also misses whole runs of ticks. Check elapsed wall time
// on return and keep the original deadline through every attempted repair.
const SAY_AFTER = 2_000;
const HELP_AFTER = 8_000;
const LIMIT = 30_000;

/**
 * @param {Pick<HTMLVideoElement, "currentTime" | "readyState"> & {seeking?:boolean}} video
 * @param {{ waiting: () => void, moving: () => void, stuck: () => void, expired?:()=>void }} tell
 * @param {()=>number} clock
 */
export function steady(video, { waiting, moving, stuck, expired }, clock = () => Date.now()) {
  let last = -1;
  let changed = 0;
  let since = 0;
  let loading = false;
  let until = Infinity;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  function clear() {
    clearTimeout(timer);
    until = Infinity;
  }
  function expire() {
    clear();
    expired?.();
  }
  function begin(start = clock(), delay = LIMIT) {
    if (until !== Infinity) return;
    until = start + LIMIT;
    timer = setTimeout(expire, delay);
  }
  function reset() {
    last = -1;
    loading = false;
    since = changed = 0;
  }
  function stop() {
    reset();
    clear();
  }
  function check() {
    if (clock() < until) return false;
    expire();
    return true;
  }
  function seek() {
    // A time jump isn't watched video. Start checking from the new target.
    last = video.currentTime;
    since = changed = clock();
  }
  const look = (/** @type {boolean} */ shouldPlay) => {
    if (!shouldPlay) {
      reset();
      check();
      return;
    }
    const now = clock();
    if (last < 0) seek();
    if (video.readyState > 0 && !video.seeking && video.currentTime !== last) {
      if (loading) moving();
      loading = false;
      // Require sustained playback. A second 'playing' event, another
      // first frame or a seek must not grant another 30 seconds.
      if (video.currentTime < last || now - changed >= SAY_AFTER) since = now;
      else if (now - since >= 1_000) clear();
      last = video.currentTime;
      changed = now;
      return;
    }
    if (check()) return;
    if (now - changed < SAY_AFTER) return;
    if (!loading) {
      loading = true;
      waiting();
    }
    if (now - changed < HELP_AFTER) return;
    begin(changed, Math.max(0, LIMIT - (now - changed)));
    reset();
    if (!check()) stuck();
  };
  return Object.assign(look, { begin, stop, seek, check, reset });
}

/**
 * A direct source with no metadata after five seconds gets an early fallback.
 * Keep the original deadline for a slow start, even if the page was suspended.
 * @param {Pick<HTMLVideoElement, "readyState">} video
 */
export function startupTimer(video) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let deadline;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let silent;
  function clear() {
    clearTimeout(deadline);
    clearTimeout(silent);
  }
  /** @param {() => void} expire @param {number} delay */
  function arm(expire, delay, firstDirect = false) {
    clear();
    const finish = () => {
      clear();
      expire();
    };
    deadline = setTimeout(finish, delay);
    if (firstDirect) {
      silent = setTimeout(() => {
        if (video.readyState === 0) finish();
      }, 5_000);
    }
  }
  return { arm, clear };
}

/**
 * @param {EventTarget & Pick<HTMLVideoElement, "paused" | "videoWidth">} video
 * @param {() => boolean} needsPicture
 * @param {() => void} started
 */
export function onPlaybackStart(video, needsPicture, started) {
  // Android WebView can emit playing before native HLS decodes a frame,
  // then immediately fail. Keep the startup timer and recovery path armed.
  let waiting = false;
  video.addEventListener("playing", () => {
    waiting = needsPicture() && video.videoWidth === 0;
    if (!waiting) started();
  });
  function picture() {
    if (!waiting || video.paused || !video.videoWidth) return;
    waiting = false;
    started();
  }
  video.addEventListener("resize", picture);
  video.addEventListener("timeupdate", picture);
  for (const event of ["emptied", "error", "pause", "ended"]) {
    video.addEventListener(event, () => {
      waiting = false;
    });
  }
}
