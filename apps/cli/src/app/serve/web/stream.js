import { anySignal, h } from "./parts.js";
// Plays an HLS stream in a browser that cannot open one by itself: Firefox,
// Android web views too old for streams cut into MP4 pieces, and an iPhone with
// Kunai in the page.
/** @import { PhoneInside, PhonePlay, PhoneQualityMenu, PhoneTracks } from "../phone-types" */
import { ask } from "./talk.js";

/** @type {WeakMap<HTMLVideoElement, PhoneTracks>} */
const audio = new WeakMap();
/** @type {WeakMap<HTMLVideoElement, PhoneQualityMenu>} */
const qualities = new WeakMap();

/** @param {HTMLVideoElement} video */
export function quality(video) {
  return (
    qualities.get(video) ?? {
      levels: [],
      selected: -1,
      choose: () => false,
    }
  );
}

/** @param {HTMLVideoElement} video */
export function soundtrack(video) {
  const stream = audio.get(video);
  if (stream && stream.tracks.length > 1) return stream;
  const native =
    /** @type {{audioTracks?: ArrayLike<{label:string,language:string,enabled:boolean}>}} */ (
      video
    );
  const tracks = Array.from(native.audioTracks ?? []);
  return {
    tracks,
    selected: tracks.findIndex((track) => track.enabled),
    /** @param {number} index */
    choose(index) {
      const target = tracks[index];
      if (!target) return false;
      target.enabled = true;
      for (const track of tracks) if (track !== target) track.enabled = false;
      return target.enabled;
    },
  };
}

/** Choose once at startup. A manual change after this belongs to the viewer.
 * @param {HTMLVideoElement} video
 * @param {PhonePlay["audio"]} preference
 */
export function preferSoundtrack(video, preference) {
  if (!preference) return;
  const menu = soundtrack(video);
  const match = preference === "dub" ? /^(en|eng)(-|$)/i : /^(ja|jpn)(-|$)/i;
  const index = menu.tracks.findIndex((track) => match.test(track.language));
  if (index >= 0 && index !== menu.selected) void menu.choose(index);
}

/** Kept small on purpose: a phone has little memory, and the stream comes from this home. */
const BUFFER = {
  maxBufferLength: 30,
  maxMaxBufferLength: 60,
  maxBufferSize: 30_000_000,
  backBufferLength: 20,
  // Low enough to start soon on a slow line. A quick one gets a sharper picture in seconds.
  abrEwmaDefaultEstimate: 3_000_000,
};

/** How long one answer may take inside the iPhone script. */
const WHOLE_ANSWER_MS = 60_000;

/**
 * The iPhone script hands over an answer only once all of it is there, so its first byte
 * comes as late as its last. The usual ten seconds for a first byte would throw a slow
 * piece away when it is nearly done, and start it again for ever.
 *
 * @param {Pick<import("hls.js").HlsConfig, "fragLoadPolicy" | "playlistLoadPolicy" | "manifestLoadPolicy">} usual
 */
export function patient({ fragLoadPolicy, playlistLoadPolicy, manifestLoadPolicy }) {
  const longer = (/** @type {import("hls.js").LoadPolicy} */ policy) => ({
    default: {
      ...policy.default,
      maxTimeToFirstByteMs: WHOLE_ANSWER_MS,
      maxLoadTimeMs: Math.max(policy.default.maxLoadTimeMs, WHOLE_ANSWER_MS),
    },
  });
  return {
    fragLoadPolicy: longer(fragLoadPolicy),
    playlistLoadPolicy: longer(playlistLoadPolicy),
    manifestLoadPolicy: longer(manifestLoadPolicy),
  };
}

/**
 * Fetched only when needed: most browsers never ask for it. A whole address, as
 * a build on Windows takes "/hls.js" for a file on its own disk.
 */
const STREAM_PLAYER = new URL("/hls.js", location.origin).href;

/** Kunai itself, when it runs in this page. @returns {PhoneInside | undefined} */
const insideApp = () => /** @type {{ KunaiInside?: PhoneInside }} */ (globalThis).KunaiInside;

/** Whether this browser takes the address of an HLS stream. Kunai in the page has no address. */
const opensHls = (/** @type {HTMLVideoElement} */ video) =>
  !insideApp() && video.canPlayType("application/vnd.apple.mpegurl") !== "";

/** iPhones have the second one from iOS 17.1. */
export const canHelp = () => "MediaSource" in globalThis || "ManagedMediaSource" in globalThis;

/**
 * Whether the page itself has to put a stream together, because the video element cannot open it.
 *
 * @param {PhonePlay} play
 * @param {HTMLVideoElement} video
 */
export const wantsPieces = ({ kind, direct }, video) =>
  !direct && (insideApp() !== undefined || (kind === "hls" && !opensHls(video)));

/** Here or in the phone's own player: both turn a track on by its mode. @param {HTMLTrackElement} track @param {TextTrackList} all @param {AbortSignal} signal */
const chosen = ({ track }, all, signal) =>
  new Promise((done) => {
    const look = () => {
      if (track.mode === "disabled") return;
      all.removeEventListener("change", look);
      done(true);
    };
    all.addEventListener("change", look, { signal });
    look();
  });

/** Blob addresses created for subtitle tracks, revoked when tracks are unloaded. @type {Set<string>} */
const trackUrls = new Set();
/** @type {WeakMap<HTMLTrackElement, string>} */
const trackUrlOf = new WeakMap();

export function releaseTracks() {
  for (const url of trackUrls) URL.revokeObjectURL(url);
  trackUrls.clear();
}

/**
 * @param {HTMLTrackElement} track
 * @param {string} address
 * @param {AbortSignal} signal
 */
export async function loadTrack(
  track,
  address,
  signal = new AbortController().signal,
  eager = false,
) {
  if (!insideApp()) {
    track.src = address;
    return;
  }
  const film = track.parentElement;
  // A film can have twenty of them, and fetching them all holds up its picture.
  if (!eager && film instanceof HTMLVideoElement && track.previousElementSibling)
    await chosen(track, film.textTracks, signal);
  if (!track.isConnected) return;
  const answer = await fetch(address, { signal });
  if (!answer.ok) throw new Error("Subtitles unavailable");
  if (!track.isConnected) return;
  const blob = await answer.blob();
  if (!track.isConnected) return;
  const previous = trackUrlOf.get(track);
  if (previous) {
    URL.revokeObjectURL(previous);
    trackUrls.delete(previous);
  }
  const url = URL.createObjectURL(blob);
  trackUrls.add(url);
  trackUrlOf.set(track, url);
  track.src = url;
}

/**
 * @param {HTMLVideoElement} video
 * @param {PhonePlay} play
 * @param {number} start
 * @param {() => void} onTrouble Told once, when it cannot go on.
 * @param {number} [preferredHeight] Height chosen on the native stream, before switching to the managed player.
 * @param {AbortSignal} signal Cancels setup before a release callback is available.
 * @returns {Promise<() => void>} Lets go of the video and its memory.
 */
export async function playInPieces(
  video,
  { media: address, kind, audio: preference },
  start,
  onTrouble,
  signal,
  preferredHeight,
) {
  const inside = insideApp();
  if (inside && kind === "file") {
    /** @type {PhoneTracks | undefined} */
    let current;
    const release = await inside.playFile(
      video,
      address,
      start,
      onTrouble,
      signal,
      (menu) => {
        current = menu;
        audio.set(video, menu);
      },
      preference,
    );
    return () => {
      if (audio.get(video) === current) audio.delete(video);
      release();
    };
  }
  /** @type {typeof import("hls.js")} */
  const player = await (inside ? inside.player() : import(STREAM_PLAYER));
  if (signal.aborted) return () => {};
  const { default: Hls, FetchLoader } = player;
  // Safari hands a page the video's memory only when AirPlay is off.
  if (!("MediaSource" in globalThis)) video.disableRemotePlayback = true;
  const hls = new Hls({
    ...BUFFER,
    ...(preference && { audioPreference: { lang: preference === "dub" ? "en" : "ja" } }),
    loader: inside ? FetchLoader : Hls.DefaultConfig.loader,
    ...(inside && patient(Hls.DefaultConfig)),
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
      const going = !video.paused;
      hls.recoverMediaError();
      // Taking the video off and on again leaves it paused.
      if (going) void video.play().catch(() => {});
      return;
    }
    over = true;
    onTrouble();
  });
  /** @type {PhoneTracks} */
  const menu = {
    get tracks() {
      return hls.audioTracks.map((track) => ({ label: track.name, language: track.lang ?? "" }));
    },
    get selected() {
      return hls.audioTrack;
    },
    choose(index) {
      if (over || signal.aborted || !hls.audioTracks[index]) return false;
      hls.audioTrack = index;
      return true;
    },
  };
  /** @type {PhoneQualityMenu} */
  const levels = {
    get levels() {
      const rows = hls.levels.map((level, index) => ({
        index,
        height: level.height || 0,
        bitrate: level.bitrate || 0,
      }));
      const counts = new Map();
      for (const row of rows) counts.set(row.height, (counts.get(row.height) ?? 0) + 1);
      return rows
        .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate)
        .map(({ index, height, bitrate }) => {
          const base = height > 0 ? `${height}p` : `Level ${index + 1}`;
          const dup = (counts.get(height) ?? 0) > 1 && bitrate > 0;
          return {
            index,
            label: dup ? `${base} (${(bitrate / 1_000_000).toFixed(1)} Mbps)` : base,
          };
        });
    },
    get selected() {
      return hls.autoLevelEnabled ? -1 : hls.currentLevel;
    },
    choose(index) {
      if (over || signal.aborted) return false;
      if (index !== -1 && !hls.levels[index]) return false;
      hls.currentLevel = index;
      return true;
    },
  };
  audio.set(video, menu);
  qualities.set(video, levels);
  if (preferredHeight)
    hls.once(Hls.Events.MANIFEST_PARSED, () => {
      if (over || signal.aborted) return;
      const index = hls.levels.findIndex((level) => level.height === preferredHeight);
      if (index >= 0) hls.startLevel = index;
      if (index >= 0) hls.loadLevel = index;
    });
  hls.attachMedia(video);
  hls.loadSource(address);
  return () => {
    if (audio.get(video) === menu) audio.delete(video);
    if (qualities.get(video) === levels) qualities.delete(video);
    if (hls.media) hls.destroy();
    over = true;
  };
}

/** Time to metadata is an upper bound for first bytes. Native video doesn't
 * expose the network's first byte. Measure the first decoded picture separately.
 * @param {HTMLVideoElement} video
 * @param {AbortSignal} signal
 * @param {(message:string)=>void} took
 */
export function measureVideo(video, signal, took) {
  const mark = (/** @type {string} */ stage) => {
    performance.clearMarks(stage);
    performance.mark(stage);
    took(stage);
  };
  const once = { once: true, signal };
  video.addEventListener("loadedmetadata", () => mark("media-metadata"), once);
  if (typeof video.requestVideoFrameCallback !== "function") return;
  const frame = video.requestVideoFrameCallback(() => mark("first-picture"));
  let seekFrame = -1;
  video.addEventListener(
    "seeking",
    () => {
      mark("seek-start");
      if (seekFrame >= 0) video.cancelVideoFrameCallback(seekFrame);
      const target = video.currentTime;
      const until = performance.now() + 10_000;
      const picture = (
        /** @type {number} */ _,
        /** @type {VideoFrameCallbackMetadata} */ metadata,
      ) => {
        // A compositor may present the previous frame once more after seeking.
        if (performance.now() > until || signal.aborted) return;
        if (metadata.mediaTime < target - 0.5 || metadata.mediaTime > target + 2)
          seekFrame = video.requestVideoFrameCallback(picture);
        else mark("seek-picture");
      };
      seekFrame = video.requestVideoFrameCallback(picture);
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      video.cancelVideoFrameCallback(frame);
      if (seekFrame >= 0) video.cancelVideoFrameCallback(seekFrame);
    },
    { once: true },
  );
}

/** @typedef {{message:string, needsLanguage?:boolean, offerAutomatic?:boolean}} SubtitleResult */
/** @type {WeakMap<HTMLVideoElement, {pick:(index:number)=>void, search:(language?:string)=>Promise<SubtitleResult|null>, refresh:()=>void}>} */
export const subtitleMenus = new WeakMap();

/** Bind subtitle discovery and selection to one playback attempt.
 * @param {HTMLVideoElement} video
 * @param {PhonePlay} play
 * @param {AbortSignal} signal
 */
export function mountSubtitles(video, play, signal) {
  /** @type {Map<string, HTMLTrackElement>} */
  const tracks = new Map();
  let revision = 0;
  let manual = false;
  const shown = () => [...video.textTracks].find((t) => t.mode === "showing");
  const choose = (/** @type {TextTrack | undefined} */ target) => {
    for (const track of video.textTracks) {
      if (track.kind !== "metadata" && track.kind !== "chapters")
        track.mode = track === target ? "showing" : "disabled";
    }
  };
  /** @param {PhonePlay["subtitles"][number]} sub */
  function append({ src, label, language }) {
    const track = h("track", { kind: "subtitles", label, srclang: language });
    tracks.set(src, track);
    video.append(track);
    return track;
  }
  video.replaceChildren();
  for (const sub of play.subtitles) {
    if (!tracks.has(sub.src)) void loadTrack(append(sub), sub.src, signal).catch(() => {});
  }
  video.addEventListener(
    "loadedmetadata",
    () => {
      if (!revision && play.showSubtitles && video.textTracks[0]) choose(video.textTracks[0]);
    },
    { once: true, signal },
  );

  /** @param {string} [language] @returns {Promise<SubtitleResult|null>} */
  async function search(more = false, language) {
    const initial = shown();
    const intent = revision;
    const query = new URLSearchParams({ session: play.session });
    if (more) query.set("more", "1");
    if (more && language) query.set("language", language);
    const limit = anySignal([signal, AbortSignal.timeout(12_000)]);
    const answer = await ask("/api/subtitles?" + query, undefined, limit).catch(() => null);
    if (signal.aborted) return null;
    const message = typeof answer?.message === "string" ? answer.message : "";
    if (answer?.needsLanguage) return { message, needsLanguage: true };
    /** @type {PhonePlay["subtitles"][number] | undefined} */
    const sub = answer?.subtitles?.[0];
    if (!sub || limit.aborted || !sub.src.startsWith("/s/" + play.session + "/"))
      return { message: message || "No subtitles found in this language." };
    const existing = tracks.get(sub.src);
    const track = existing ?? append(sub);
    if (!existing) {
      try {
        await loadTrack(track, sub.src, limit, true);
      } catch {
        track.remove();
        tracks.delete(sub.src);
        menu.refresh();
        return { message: "Couldn’t load these subtitles. Try again." };
      }
    }
    if (signal.aborted || !track.isConnected) return null;
    // A manual search takes precedence over a background lookup. A later
    // selection (including Off) wins over either, even while loading the VTT.
    const select =
      intent === revision && initial === shown() && (more || (!manual && !revision && !initial));
    if (select) choose(track.track);
    menu.refresh();
    return {
      message:
        message || (select ? `${sub.label} subtitles on.` : `${sub.label} subtitles available.`),
      offerAutomatic: more && answer.offerAutomatic === true,
    };
  }
  const menu = {
    pick(/** @type {number} */ index) {
      revision++;
      choose(video.textTracks[index]);
    },
    search(language = "") {
      manual = true;
      return search(true, language);
    },
    refresh() {},
  };
  subtitleMenus.set(video, menu);
  video.addEventListener("playing", () => void search(), { once: true, signal });
}

/** @param {HTMLVideoElement} video @param {PhonePlay} play @param {boolean} pieces */
export function prepareTracks(video, play, pieces) {
  if (play.start > 0) video.currentTime = play.start;
  // Remuxed files pick the soundtrack before attaching.
  if (!pieces || play.kind === "hls") preferSoundtrack(video, play.audio);
}
