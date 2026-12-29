/**
 * The player over the page: finds a stream, starts it, and says what is happening meanwhile.
 *
 * @import { PhoneAround, PhoneAsked, PhoneAudio, PhoneElsewhere, PhoneEpisodeRef, PhonePlay, PhoneProgress, PhoneSkip, PhoneTitle } from "../phone-types"
 */

import { controls, neighbours } from "./controls.js";
import { asksOutside, showElsewhere } from "./elsewhere.js";
import { around } from "./episodes.js";
import { dismissAbove, focusLayer, present, sheet } from "./layers.js";
import { code, h, icon, message, need, nowPlaying, picture } from "./parts.js";
import { playbackChoices } from "./settings.js";
import { createSleepTimer } from "./sleep.js";
import { watchSources, playbackPanel } from "./states.js";
import { steady } from "./steady.js";
import {
  canHelp,
  loadTrack,
  measureVideo,
  playInPieces,
  preferSoundtrack,
  releaseTracks,
  wantsPieces,
} from "./stream.js";
import { app, art, ask, begin, cards, inside, listed, releaseSession, took } from "./talk.js";
import {
  createSkipOffer,
  fetchSkips,
  loadEpisodeRail,
  skipNote,
  startNextCountdown,
} from "./upnext.js";

const REPORT_EVERY_MS = inside ? 5_000 : 10_000;

const PINNED_LIMIT_MS = 7_000;
const START_LIMIT_MS = 12_000;
/** A stream the phone opens by itself starts sooner, or not at all. */
const DIRECT_LIMIT_MS = 8_000;
const MAX_VERSIONS = 4;

const player = need("player", HTMLElement);
const screen = need("screen", HTMLElement);
const video = need("video", HTMLVideoElement);
const cover = need("cover", HTMLElement);
const playing = need("playing", HTMLElement);
const episodes = need("episodes", HTMLElement);
const skip = need("skip", HTMLElement);
const skipOffer = createSkipOffer(skip);

const sleep = createSleepTimer({
  onExpire: () => {
    cancelCountdown();
    video.pause();
    if (now) now.wanted = false;
    took("sleep timer paused playback");
    drawPlaying();
  },
  onChange: () => {
    if (now) drawPlaying();
  },
});

function showOptions() {
  if (now?.play)
    sheet(
      "Playback options",
      playbackChoices(now.play, video, worked.get(now.key), pick, swap, {
        minutes: sleep.state.minutes,
        stopAfterCurrent: sleep.state.stopAfterCurrent,
        hasEpisodes: Boolean(now.ref),
        setMinutes: (minutes) => sleep.setMinutes(minutes),
        setStopAfterCurrent: (on) => sleep.setStopAfterCurrent(on),
      }),
    );
}

const refreshControls = controls(video, player, screen, showOptions, () => {
  if (now?.near.after) void start(now.key, now.near.after);
});
/** Confirmed by a playing event, never by a successful lookup alone. @type {Map<string,string>} */
const worked = new Map();

export const isOpen = () => !player.hidden;

/** @type {{ key: string, ref: PhoneEpisodeRef | undefined, play: PhonePlay | null, versions: number, reported: number, begun: boolean, unsupported: boolean, pieces: boolean, asked: Map<string, PhoneAsked>, work: AbortController, audio: PhoneAudio | undefined, source: string | undefined, skips: readonly PhoneSkip[], skipped: Set<PhoneSkip>, at: number, resume: number | undefined, wanted: boolean,  near: PhoneAround, whole: AbortController, outside: (PhoneElsewhere & { at: number, duration: number }) | null } | null} */
let now = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let startLimit;
function beginWait() {
  look.reset();
  look.begin();
}
function endWait() {
  look.stop();
  clearTimeout(startLimit);
}
/** @type {(() => void) | undefined} */
let stopCountdown;
function cancelCountdown() {
  stopCountdown?.();
  stopCountdown = undefined;
}
let stopLooking = () => {};
/** Lets go of a stream the page itself puts together. */
let letGo = () => {};
let reports = 0;
/** Last session returned by the server but not yet confirmed by the player. @type {string|undefined} */
let pendingSession;
function releasePending() {
  if (pendingSession) releaseSession(pendingSession);
  pendingSession = undefined;
}

/**
 * What stands in the picture's place until there is one.
 *
 * @param {string} words
 * @param {Node} [mark]
 */
function show(words, mark = h("i", { class: "spin" })) {
  screen.classList.add("covered-video");
  screen.classList.toggle("buffering", Boolean(now?.begun || player.classList.contains("locked")));
  const image = now ? (art.get(now.key) ?? cards.get(now.key)?.poster) : undefined;
  // The same picture stays put while the words under it change.
  const old = cover.querySelector("img");
  const still = old && old.getAttribute("src") === image ? old : picture(image, true);
  cover.replaceChildren(...(still ? [still] : []), mark, h("p", {}, words));
}

function uncover() {
  screen.classList.remove("covered-video", "buffering");
  cover.replaceChildren();
}

/** Where they are. A video that broke, or has yet to start, says 0, which is not where they were. */
const place = () =>
  now?.outside?.at ?? (video.readyState > 0 && now?.begun ? video.currentTime : (now?.at ?? 0));

const NEEDS_ANOTHER_BROWSER =
  "This browser cannot play the kind of stream Kunai found. Use a current version of it, or of Chrome, Firefox or Safari.";

/**
 * @param {string} key
 * @param {PhoneEpisodeRef} [ref]
 * @param {number} [from]
 * @param {string} [offlineJobId]
 */
export async function start(key, ref, from, offlineJobId) {
  if (app?.beginPlayback?.() === false) return;
  performance.clearMarks("play-tap");
  performance.mark("play-tap");
  void report("stopped");
  // The next episode goes on in the language picked for this one.
  const audio = now?.key === key ? now.audio : undefined;
  leaveOutside();
  now?.whole.abort();
  neighbours(null, null);
  episodes.replaceChildren();
  player.scrollTo(0, 0);
  // Inside the tap: iPhones only let a video start later if it was touched now.
  unload();
  now?.work.abort();
  cancelCountdown();
  endWait();
  if (player.hidden) present(player, () => void close());
  refreshControls(false);
  now = {
    key,
    ref,
    play: null,
    versions: 0,
    reported: 0,
    begun: false,
    unsupported: false,
    pieces: false,
    asked: new Map(),
    work: new AbortController(),
    audio,
    source: worked.get(key),
    skips: [],
    skipped: new Set(),
    near: {},
    at: 0,
    resume: from,
    wanted: false,

    whole: new AbortController(),
    outside: null,
  };
  if (offlineJobId) {
    beginWait();
    show("Opening saved copy");
    const mine = now;
    try {
      /** @type {PhonePlay} */
      const play = await ask("/api/downloads/play", { id: offlineJobId }, mine.work.signal);
      if (now !== mine || mine.work.signal.aborted) return;
      mine.play = play;
      open(play);
      drawPlaying();
    } catch (error) {
      if (now === mine && !mine.work.signal.aborted) fail(message(error));
    }
    return;
  }
  begin([cards.get(key)?.title ?? key, ref && code(ref)].filter(Boolean).join(" "));
  await find(from, Boolean(now.source));
}

/** Plays a title saved offline in the Android app through the same player. */
addEventListener("playoffline", (event) => {
  if (event instanceof CustomEvent && typeof event.detail === "string")
    void start(`offline:${event.detail}`, undefined, undefined, event.detail);
});

/**
 * Asks Kunai for a stream, and again for another when this browser cannot play it.
 *
 * @param {number} [from]
 * @param {boolean} [picked] Someone chose where it comes from, so nothing has failed.
 */
async function find(from, picked = false, unavailable = false) {
  // Includes automatic episode changes, remote controls and recovery after stalls.
  dismissAbove(player);
  const mine = now;
  if (!mine) return;
  leaveOutside();
  // Asking twice in a row leaves only the newer question open.
  mine.work.abort();
  const work = new AbortController();
  mine.work = work;
  mine.begun = false;
  mine.at = from ?? mine.at;
  mine.resume = from;
  beginWait();
  const { key, ref } = mine;
  const previous = mine.play;
  const avoid = unavailable ? mine.source : undefined;
  const failed = picked ? undefined : previous?.session;
  // Stop buffering as soon as we switch, even if the next lookup never answers.
  mine.play = null;
  if (previous) unload();
  // A picked source that fails makes room for the others.
  if (!picked) {
    mine.source = undefined;
    worked.delete(key);
  }
  const { source, audio } = mine;
  mine.skips = [];
  skipOffer.reset();
  mine.versions += 1;
  // The search before this one was called off, so those never answered.
  for (const [name, { state }] of mine.asked) if (state === "asking") mine.asked.delete(name);
  show(
    unavailable
      ? "That source didn’t answer. Trying the others…"
      : failed
        ? "That source didn’t play. Trying another…"
        : source
          ? "Trying your source…"
          : "Finding a source…",
  );
  drawPlaying();
  stopLooking = watchSources(playing, mine.asked, work.signal);
  clearTimeout(startLimit);
  if (source) {
    startLimit = setTimeout(() => {
      if (!work.signal.aborted && now === mine && !mine.play) void find(from, false, true);
    }, PINNED_LIMIT_MS);
  }
  try {
    // From the last home, a title can be tapped before Kunai has listed it again.
    if (!inside) await listed(key);
    if (now !== mine || work.signal.aborted || look.check()) return;
    /** @type {PhonePlay} */
    const play = await ask(
      "/api/play",
      {
        key,
        season: ref?.season,
        episode: ref?.episode,
        start: from,
        failed,
        source,
        avoid,
        audio,
      },
      work.signal,
    );
    if (now !== mine || work.signal.aborted || look.check()) return releaseSession(play.session);
    pendingSession = play.session;
    stopLooking();
    took(`${play.source} answered: ${play.kind}${play.direct ? ", opens alone" : ""}`);
    mine.play = play;
    mine.at = play.start;
    mine.resume = play.start;

    mine.begun = false;
    mine.pieces = false;
    if (wantsPieces(play, video) && !canHelp()) {
      // Another source may have a plain file.
      mine.unsupported = true;
      return another();
    }
    show("Starting");
    open(play);
    drawPlaying();
  } catch (error) {
    if (now !== mine || work.signal.aborted) return;
    if (source) {
      await find(from, false, true);
      return;
    }
    fail(mine.unsupported ? NEEDS_ANOTHER_BROWSER : message(error));
  }
}

/** Takes the other site's player away, if it is there. */
function leaveOutside() {
  if (!now?.outside) return;
  now.outside = null;
  unload();
}

/** Plays on another site's player, which needs no stream and no script from Kunai. */
async function playOutside() {
  const mine = now;
  if (!mine) return;
  mine.work.abort();
  const work = new AbortController();
  mine.work = work;
  stopLooking();
  endWait();
  mine.begun = false;
  beginWait();
  try {
    /** @type {PhoneElsewhere} */
    const found = await ask("/api/elsewhere", asksOutside(mine), work.signal);
    if (now !== mine || work.signal.aborted) return releaseSession(found.session);
    pendingSession = undefined;
    unload();
    mine.play = null;
    mine.begun = false;
    const outside = { ...found, at: found.start, duration: 0 };
    mine.outside = outside;
    took(`in the player of ${new URL(found.address).host}`);
    uncover();
    screen.classList.add("external");
    letGo = showElsewhere(screen, found.address, ({ event, at, duration }) => {
      if (now?.outside !== outside) return;
      if (event === "pause" || event === "ended" || at !== outside.at) endWait();
      if (event !== "pause" && event !== "ended") look.begin();
      if (event !== "ended") outside.at = at;
      outside.duration = duration || outside.duration;
      if (event === "ended") return void offerNext();
      if (event === "pause") return void report("paused");
      if (event === "seeked") return void report("seeked");
      if (!mine.begun) {
        mine.begun = true;
        void findEpisodes();
      } else if (event === "timeupdate" && Date.now() - mine.reported < REPORT_EVERY_MS) return;
      void report("playing");
    });
    drawPlaying();
  } catch (error) {
    if (now === mine && !work.signal.aborted) fail(message(error));
  }
}

/** @param {PhonePlay} play */
function open(play) {
  letGo();
  void findSkips(play);
  if (now) measureVideo(video, now.work.signal, took);
  video.replaceChildren(
    ...play.subtitles.map(({ src, label, language }) => {
      const track = h("track", { kind: "subtitles", label, srclang: language });
      queueMicrotask(() => void loadTrack(track, src).catch(() => {}));
      return track;
    }),
  );
  const pieces = wantsPieces(play, video);
  video.addEventListener(
    "loadedmetadata",
    () => {
      // The video before this one may have been closed while it was still loading.
      if (now?.play !== play) return;
      if (play.start > 0) video.currentTime = play.start;
      // A remuxed file already picked its track before attaching.
      if (!pieces || play.kind === "hls") preferSoundtrack(video, play.audio);
      const first = video.textTracks[0];
      if (first && play.showSubtitles) first.mode = "showing";
      drawPlaying();
    },
    { once: true },
  );
  if (pieces) void openInPieces(play, play.start);
  else {
    video.src = play.direct ?? play.media;
    clearTimeout(startLimit);
    startLimit = setTimeout(tooSlow, play.direct ? DIRECT_LIMIT_MS : START_LIMIT_MS);
    roll(play);
  }
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: play.detail ? `${play.title}, ${play.detail}` : play.title,
      artist: "Kunai",
      artwork: play.poster ? [{ src: play.poster }] : [],
    });
  }
}

/** @param {PhonePlay} play */
function roll(play) {
  video.play().catch((error) => {
    if (now?.play !== play) return;
    took(`play: ${error instanceof Error ? error.name : error}`);
    if (!(error instanceof DOMException && error.name === "NotAllowedError")) {
      return;
    }
    endWait();
    const tap = h("button", { class: "tap", type: "button", "aria-label": "Play" }, icon("play"));
    tap.addEventListener("click", () => {
      if (now?.play !== play) return;
      beginWait();
      startLimit = setTimeout(tooSlow, START_LIMIT_MS);
      show("Starting");
      roll(play);
    });
    show("Tap to play", tap);
  });
}

/**
 * @param {PhonePlay} play
 * @param {number} from
 */
async function openInPieces(play, from) {
  if (!now) return;
  beginWait();
  now.at = from;
  now.resume = from;
  now.pieces = true;
  now.begun = false;
  letGo();
  clearTimeout(startLimit);
  startLimit = setTimeout(tooSlow, START_LIMIT_MS);
  const { signal } = now.work;
  try {
    const release = await playInPieces(video, play, from, broke, signal);
    if (signal.aborted || now?.play !== play) return release();
    letGo = release;
    roll(play);
  } catch {
    if (!signal.aborted && now?.play === play) another();
  }
}

/**
 * Web views on older Android say they open HLS and even that it plays, then
 * break at one cut into MP4 pieces. The same stream gets a second chance.
 *
 * @param {number} from
 */
function mend(from) {
  if (!now?.play || now.pieces || !canHelp()) return false;
  // Kunai in the page can hand over a plain file bit by bit too.
  if (now.play.kind !== "hls" && !inside) return false;
  took("again, in pieces");
  void openInPieces(now.play, from);
  return true;
}

function tooSlow() {
  took("no picture in time");
  // Its server was already asked without Kunai between: the same one is no quicker with it.
  another(!now?.play?.direct || now.source !== undefined);
}

function another(sameAgain = true) {
  if (!now?.play || now.begun || look.check()) return;
  if (now.key.startsWith("offline:"))
    return fail("This download won’t play. Try downloading it again.");
  clearTimeout(startLimit);
  if (sameAgain && mend(now.at)) return;
  if (now.versions >= MAX_VERSIONS)
    return fail(
      now.unsupported
        ? NEEDS_ANOTHER_BROWSER
        : `Kunai found ${MAX_VERSIONS} streams and none of them started. Try again in a few minutes.`,
    );
  void find(now.at);
}

function unload() {
  screen.classList.remove("external");
  letGo();
  letGo = () => {};
  releaseTracks();
  video.removeAttribute("src");
  video.replaceChildren();
  video.load();
}

/** @param {string} words */
function fail(words) {
  player.classList.remove("locked");
  releasePending();
  dismissAbove(player);
  now?.work.abort();
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  endWait();
  stopLooking();
  if (now) {
    if (now.begun) {
      now.resume = place();
      void report("stopped");
    }
    now.outside = null;
    now.play = null;
    now.begun = false;
    now.wanted = false;
    worked.delete(now.key);
  }
  app?.closed();
  unload();
  if (navigator.onLine === false && !now?.key.startsWith("offline:"))
    words = "Your phone is offline. Connect it and try again.";
  took(words);
  show("Did not play", icon("failed"));
  // One that had not answered yet did not say that it has nothing.
  for (const [name, { state }] of now?.asked ?? []) if (state === "asking") now?.asked.delete(name);
  drawPlaying(words);
  if (!player.hidden && !player.inert) focusLayer(player);
}

/** @param {PhonePlay} play */
async function findSkips(play) {
  const skips = await fetchSkips(play.session, now?.work.signal);
  if (now?.play === play && skips) now.skips = skips;
}

/** Fills in what is around this episode, once the video itself no longer needs the line. */
function findEpisodes() {
  const mine = now;
  if (!mine?.ref) return;
  void loadEpisodeRail({
    key: mine.key,
    ref: mine.ref,
    signal: mine.whole.signal,
    episodesEl: episodes,
    isCurrent: () => now === mine,
    getNear: () => mine.near,
    onStart: (key, episode) => void start(key, episode),
    onNear: (near) => {
      mine.near = near;
      // Once the video has ended, the offer of the next one stands there.
      if (mine.begun) drawPlaying();
    },
  });
}

/** Another source or language, from the same second. @param {{ source?: string, audio?: PhoneAudio }} wish */
function pick(wish) {
  if (!now?.play) return;
  const at = place();
  void report("stopped");
  video.pause();
  now.source = wish.source;
  now.audio = wish.audio ?? now.audio;
  now.versions = 0;
  endWait();
  void find(at, true);
}

/** @param {string} [trouble] */
function drawPlaying(trouble) {
  if (!now) return;
  const { key, ref, play, near, resume, outside } = now;
  refreshControls(Boolean(near.after && play && !trouble));
  screen.classList.toggle("failed", Boolean(trouble));
  const sleepLabel = sleep.label();
  playbackPanel(
    playing,
    now,
    {
      start,
      retry: () =>
        void start(
          key,
          ref,
          outside ? place() : resume,
          key.startsWith("offline:") ? key.slice(8) : undefined,
        ),
      playOutside,
      options: showOptions,
      notes: trouble
        ? []
        : [
            sleepLabel ? h("p", { class: "small dim", role: "status" }, sleepLabel) : "",
            ...skipNote(key, near, (targetKey, targetRef) => void start(targetKey, targetRef)),
          ],
    },
    trouble,
  );
}

function broke() {
  took(
    `the video stopped: ${video.error?.message || `error ${video.error?.code ?? "in the stream"}`}`,
  );
  if (!now?.play) return;
  if (!now.begun) return another();
  goOn();
}

// A stalled seek already targets the right timestamp. Reopening the same
// manifest through the bridge loses the buffer and repeats the slow request.
function goOn() {
  if (!now?.play || look.check()) return;
  const at = place();
  if (now.key.startsWith("offline:") || now.versions >= MAX_VERSIONS)
    return fail("The video stopped. Check your connection and try again.");
  look.begin();
  void report("stopped");
  void find(at);
}

/** Someone watching a bad copy asks for a different one and keeps their place. */
function swap() {
  if (!now?.play) return;
  const at = place();
  if (now.begun) void report("stopped");
  video.pause();
  now.versions = 0;
  endWait();
  void find(at);
}

export function close() {
  const told = report("stopped");
  const key = now?.key;
  if (told) void told.then(() => dispatchEvent(new CustomEvent("librarychange", { detail: key })));
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  now?.work.abort();
  now?.whole.abort();
  now = null;
  episodes.replaceChildren();
  skipOffer.reset();
  endWait();
  cancelCountdown();
  stopLooking();
  sleep.reset();
  player.hidden = true;
  app?.closed();
  player.classList.remove("locked");
  uncover();
  unload();
  return told;
}

/**
 * @param {PhoneProgress["state"]} state
 * @returns {Promise<{ finished: boolean }> | undefined}
 */
function report(state) {
  if (state === "stopped") releasePending();
  const shown = now?.outside ?? now?.play;
  if (!now || !shown || !now.begun) return undefined;
  now.reported = Date.now();
  const length = now.outside?.duration ?? video.duration;
  const duration = Number.isFinite(length) ? length : 0;
  /** @type {PhoneProgress} */
  const body = {
    session: shown.session,
    position: state === "ended" && !now.outside ? video.currentTime : place(),
    duration,
    state,
    order: (reports += 1),
  };
  if (state === "stopped") now.begun = false;
  return ask("/api/progress", body).catch(() => ({ finished: false }));
}

/** Keeps the app's lock screen controls and small window in step with the video. */
function tellApp() {
  if (!app || !now?.play || !now.begun) return;
  app.playing(JSON.stringify(nowPlaying(now.play, video)));
}

async function offerNext() {
  endWait();
  const mine = now;
  const ended = report("ended");
  if (ended)
    void ended.then(() => dispatchEvent(new CustomEvent("librarychange", { detail: mine?.key })));
  if (!mine?.ref || !ended) return;
  mine.begun = false;
  await ended;
  const near = await around(mine.key, mine.ref).catch(() => mine.near);
  if (now !== mine || mine.begun) return;
  mine.near = near;
  drawPlaying();
  const { after: next } = near;
  if (!next) return;
  cancelCountdown();
  stopCountdown = startNextCountdown({
    key: mine.key,
    next,
    playingEl: playing,
    stopAfter: sleep.consumeStopAfterCurrent(),
    autoNext: Boolean((mine.outside ?? mine.play)?.autoNext),
    onStart: (key, episode) => void start(key, episode),
  });
}

video.addEventListener("playing", () => {
  if (!now?.play || look.check()) return;
  if (stopCountdown) {
    // They went back into the episode that had ended, so the next one waits.
    cancelCountdown();
    drawPlaying();
  }
  pendingSession = undefined;
  if (now.begun && now.wanted) return;
  look.seek();
  worked.set(now.key, now.play.sourceId);
  now.begun = true;
  now.wanted = true;
  took("playing");
  clearTimeout(startLimit);
  uncover();
  void report("playing");
  findEpisodes();
});
video.addEventListener("timeupdate", () => skipOffer.update(now, video));
video.addEventListener("timeupdate", () => {
  // While it jumps, the new place is not a place they watched up to.
  if (now?.begun && !video.paused && !video.seeking && Date.now() - now.reported >= REPORT_EVERY_MS)
    void report("playing");
});
video.addEventListener("pause", () => {
  // Taking a stream apart to mend it pauses the video too, and nobody asked for that.
  if (now?.begun && !now.outside && video.readyState > 0 && video.paused) {
    now.wanted = false;
    endWait();
    uncover();
  }
  if (!video.ended) void report("paused");
});
video.addEventListener("seeking", () => {
  if (now?.begun && !now.outside && now.wanted) look.seek();
});
video.addEventListener("play", () => {
  if (now?.begun && !now.outside && !now.wanted) {
    now.wanted = true;
    look.seek();
    void report("playing");
  }
});
video.addEventListener("seeked", () => void report("seeked"));
video.addEventListener("ended", () => void offerNext());
for (const step of ["loadedmetadata", "canplay", "stalled"])
  video.addEventListener(step, () => {
    if (now && !now.begun) took(`video ${step}`);
  });
video.addEventListener("error", () => {
  // Pieces that will not play are first mended by the part that puts them together.
  if (video.getAttribute("src") && !now?.pieces) broke();
});

for (const change of ["playing", "pause", "seeked"]) video.addEventListener(change, tellApp);

const look = steady(video, {
  expired: () => fail("The video didn’t load in 30 seconds. Check your connection and try again."),
  waiting: () => show("Buffering…"),
  moving: uncover,
  stuck() {
    took("the video stood still");
    goOn();
  },
});
function inspect() {
  if (now?.begun && video.readyState > 0 && !video.seeking) now.at = video.currentTime;
  look(Boolean(now?.begun && now.wanted && !now.outside && !video.ended));
}
setInterval(inspect, 500);
addEventListener("pageshow", inspect);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) inspect();
  if (document.hidden && now?.begun && !now.outside && !video.paused && !video.ended)
    void report("playing");
});
addEventListener("pagehide", () => void report("stopped"));

addEventListener("kunai:closing", (event) => {
  if (event instanceof CustomEvent && now) event.detail.push(close());
});
