// Plays an HLS stream in a browser that cannot open one by itself: Firefox, and
// Android web views too old for streams cut into MP4 pieces.

/** Kept small on purpose: a phone has little memory, and the stream comes from this home. */
const BUFFER = {
  maxBufferLength: 30,
  maxMaxBufferLength: 60,
  maxBufferSize: 30_000_000,
  backBufferLength: 20,
  // What a home line usually carries, so the first picture is not the smallest one.
  abrEwmaDefaultEstimate: 6_000_000,
};

/**
 * Fetched only when needed: most browsers never ask for it. A whole address, as
 * a build on Windows takes "/hls.js" for a file on its own disk.
 */
const STREAM_PLAYER = new URL("/hls.js", location.origin).href;

/** iPhones have no `MediaSource` and need none: Safari opens every HLS stream itself. */
export const canHelp = () => "MediaSource" in globalThis;

/**
 * @param {HTMLVideoElement} video
 * @param {string} address
 * @param {number} start
 * @param {() => void} onTrouble Told once, when it cannot go on.
 * @returns {Promise<() => void>} Lets go of the video and its memory.
 */
export async function playInPieces(video, address, start, onTrouble) {
  /** @type {typeof import("hls.js")} */
  const { default: Hls } = await import(STREAM_PLAYER);
  const hls = new Hls({
    ...BUFFER,
    startPosition: start > 0 ? start : -1,
    // The page sends its own subtitles, and its rules allow no worker.
    enableWorker: false,
    timelineController: undefined,
    subtitleTrackController: undefined,
    subtitleStreamController: undefined,
  });
  let mended = false;
  let over = false;
  hls.on(Hls.Events.ERROR, (_, { fatal, type }) => {
    if (!fatal || over) return;
    if (type === Hls.ErrorTypes.MEDIA_ERROR && !mended) {
      mended = true;
      hls.recoverMediaError();
      return;
    }
    over = true;
    onTrouble();
  });
  hls.attachMedia(video);
  hls.loadSource(address);
  return () => {
    if (hls.media) hls.destroy();
    over = true;
  };
}
