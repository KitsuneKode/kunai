/**
 * The player over the page: finds a stream, starts it, and says what is happening meanwhile.
 *
 * @import { PhoneAsked, PhoneEpisodeRef, PhonePlay, PhoneProgress, PhoneTitle } from "../phone-types"
 */

import { code, h, icon, message, need, nowPlaying, picture } from "./parts.js";
import { askedList, reportButton } from "./states.js";
import { canHelp, loadTrack, playInPieces, wantsPieces } from "./stream.js";
import { app, art, ask, begin, cards, inside, listed, took } from "./talk.js";

const REPORT_EVERY_MS = 10_000;
const START_LIMIT_MS = 30_000;
/** A stream the phone opens by itself starts sooner, or not at all. */
const DIRECT_LIMIT_MS = 15_000;
const LOOK_EVERY_MS = 600;
const SLOW_AFTER_MS = 10_000;
const NEXT_IN_SECONDS = 8;
const MAX_VERSIONS = 4;

const player = need("player", HTMLElement);
const video = need("video", HTMLVideoElement);
const cover = need("cover", HTMLElement);
const playing = need("playing", HTMLElement);

export const isOpen = () => !player.hidden;

/** @type {{ key: string, ref: PhoneEpisodeRef | undefined, play: PhonePlay | null, versions: number, reported: number, begun: boolean, unsupported: boolean, pieces: boolean, asked: Map<string, PhoneAsked>, slow: boolean, work: AbortController } | null} */
let now = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let startLimit;
/** @type {ReturnType<typeof setInterval> | undefined} */
let countdown;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let looking;
/** Lets go of a stream the page itself puts together. */
let letGo = () => {};
let reports = 0;

/**
 * What stands in the picture's place until there is one.
 *
 * @param {string} words
 * @param {Node} [mark]
 */
function show(words, mark = h("i", { class: "spin" })) {
  const image = now ? (art.get(now.key) ?? cards.get(now.key)?.poster) : undefined;
  // The same picture stays put while the words under it change.
  const old = cover.querySelector("img");
  const still = old && old.getAttribute("src") === image ? old : picture(image, true);
  cover.replaceChildren(...(still ? [still] : []), mark, h("p", {}, words));
}

const uncover = () => cover.replaceChildren();

/** Follows which sources Kunai is asking, until it has an answer. @param {AbortSignal} signal */
function watchSearch(signal) {
  const mine = now;
  const begun = performance.now();
  const look = async () => {
    const found = await ask("/api/asked", undefined, signal).catch(() => null);
    if (signal.aborted || now !== mine || !mine) return;
    /** @type {readonly PhoneAsked[]} */
    const asked = found?.asked ?? [];
    for (const one of asked) {
      if (mine.asked.get(one.source)?.state !== one.state) took(`${one.source}: ${one.state}`);
      mine.asked.set(one.source, one);
    }
    mine.slow = performance.now() - begun > SLOW_AFTER_MS;
    if (!mine.play) drawPlaying();
    looking = setTimeout(look, LOOK_EVERY_MS);
  };
  clearTimeout(looking);
  looking = setTimeout(look, LOOK_EVERY_MS / 2);
}

const NEEDS_ANOTHER_BROWSER =
  "This browser cannot play the kind of stream Kunai found. Use a current version of it, or of Chrome, Firefox or Safari.";

/**
 * @param {string} key
 * @param {PhoneEpisodeRef} [ref]
 * @param {number} [from]
 */
export async function start(key, ref, from) {
  void report("stopped");
  // Inside the tap: iPhones only let a video start later if it was touched now.
  video.load();
  now?.work.abort();
  clearInterval(countdown);
  if (player.hidden) history.pushState({ player: true }, "");
  player.hidden = false;
  document.body.style.overflow = "hidden";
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
    slow: false,
    work: new AbortController(),
  };
  begin([cards.get(key)?.title ?? key, ref && code(ref)].filter(Boolean).join(" "));
  await find(from);
}

/**
 * Asks Kunai for a stream, and again for another when this browser cannot play it.
 *
 * @param {number} [from]
 */
async function find(from) {
  const mine = now;
  if (!mine) return;
  // Asking twice in a row leaves only the newer question open.
  mine.work.abort();
  const work = new AbortController();
  mine.work = work;
  const { key, ref } = mine;
  const failed = mine.play?.session;
  mine.versions += 1;
  mine.play = null;
  // The search before this one was called off, so those never answered.
  for (const [source, { state }] of mine.asked) if (state === "asking") mine.asked.delete(source);
  show(failed ? "That one did not play. Trying another." : "Finding a source");
  drawPlaying();
  watchSearch(work.signal);
  try {
    // From the last home, a title can be tapped before Kunai has listed it again.
    await listed();
    /** @type {PhonePlay} */
    const play = await ask(
      "/api/play",
      { key, season: ref?.season, episode: ref?.episode, start: from, failed },
      work.signal,
    );
    if (now !== mine || work.signal.aborted) return;
    clearTimeout(looking);
    took(`${play.source} answered: ${play.kind}${play.direct ? ", opens alone" : ""}`);
    mine.play = play;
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
    fail(mine.unsupported ? NEEDS_ANOTHER_BROWSER : message(error));
  }
}

/** @param {PhonePlay} play */
function open(play) {
  letGo();
  video.replaceChildren(
    ...play.subtitles.map(({ src, label, language }) => {
      const track = h("track", { kind: "subtitles", label, srclang: language });
      queueMicrotask(() => void loadTrack(track, src).catch(() => {}));
      return track;
    }),
  );
  if (wantsPieces(play, video)) void openInPieces(play, play.start);
  else video.src = play.direct ?? play.media;
  video.addEventListener(
    "loadedmetadata",
    () => {
      // The video before this one may have been closed while it was still loading.
      if (now?.play !== play) return;
      if (play.start > 0) video.currentTime = play.start;
      const first = video.textTracks[0];
      if (first && play.showSubtitles) first.mode = "showing";
    },
    { once: true },
  );
  clearTimeout(startLimit);
  startLimit = setTimeout(tooSlow, play.direct ? DIRECT_LIMIT_MS : START_LIMIT_MS);
  roll(play);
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
      if (video.readyState > 0) uncover();
      return;
    }
    clearTimeout(startLimit);
    const tap = h("button", { class: "tap", type: "button", "aria-label": "Play" }, icon("play"));
    tap.addEventListener("click", () => {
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
  now.pieces = true;
  now.begun = false;
  letGo();
  clearTimeout(startLimit);
  startLimit = setTimeout(tooSlow, START_LIMIT_MS);
  try {
    const release = await playInPieces(video, play, from, broke);
    if (now?.play !== play) return release();
    letGo = release;
    roll(play);
  } catch {
    if (now?.play === play) another();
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
  another();
}

function another() {
  if (!now?.play || now.begun) return;
  clearTimeout(startLimit);
  if (mend(now.play.start)) return;
  if (now.versions >= MAX_VERSIONS)
    return fail(
      now.unsupported
        ? NEEDS_ANOTHER_BROWSER
        : `Kunai found ${MAX_VERSIONS} streams and none of them started. Try again in a few minutes.`,
    );
  void find(now.play.start);
}

/** @param {string} words */
function fail(words) {
  clearTimeout(startLimit);
  clearTimeout(looking);
  app?.closed();
  letGo();
  video.removeAttribute("src");
  video.replaceChildren();
  video.load();
  if (navigator.onLine === false) words = "Your phone is offline. Connect it and try again.";
  took(words);
  show("Did not play", icon("failed"));
  for (const one of now?.asked.values() ?? [])
    if (one.state === "asking") now?.asked.set(one.source, { ...one, state: "nothing" });
  drawPlaying(words);
}

/** @param {string} [trouble] */
function drawPlaying(trouble) {
  if (!now) return;
  const { key, ref, play, asked, slow } = now;
  const title = play?.title ?? cards.get(key)?.title ?? "";
  const detail = [play?.detail ?? (ref && code(ref)), play && `from ${play.source}`];
  const list = play && !trouble ? [] : [...asked.values()];
  playing.replaceChildren(
    h(
      "div",
      {},
      h("h2", {}, title),
      h("p", { class: "small dim" }, detail.filter(Boolean).join(", ")),
    ),
    trouble ? h("p", { class: "bad", role: "alert" }, trouble) : "",
    h(
      "div",
      { class: "actions" },
      trouble &&
        h(
          "button",
          { class: "go", type: "button", click: () => void start(key, ref) },
          "Try again",
        ),
      play &&
        !trouble &&
        h("button", { class: "quiet", type: "button", click: swap }, "Try another version"),
      trouble && reportButton(),
      h(
        "button",
        { class: "quiet", type: "button", click: () => history.back() },
        play || trouble ? "Close" : "Cancel",
      ),
    ),
    list.length > 0 ? askedList(list) : "",
    slow && !play && !trouble
      ? h("p", { class: "small dim" }, "Still looking. Some sources are slow to answer.")
      : "",
  );
}

function broke() {
  took(
    `the video stopped: ${video.error?.message || `error ${video.error?.code ?? "in the stream"}`}`,
  );
  if (!now?.play) return;
  if (!now.begun) return another();
  if (mend(video.currentTime || now.play.start)) return;
  // It played and then broke: the same episode from here, from another version.
  swap();
}

/** Someone watching a bad copy asks for a different one and keeps their place. */
function swap() {
  if (!now?.play) return;
  const at = video.currentTime;
  void report("stopped");
  video.pause();
  now.versions = 0;
  void find(at);
}

export function close() {
  const told = report("stopped");
  app?.closed();
  now?.work.abort();
  now = null;
  clearTimeout(startLimit);
  clearInterval(countdown);
  clearTimeout(looking);
  player.hidden = true;
  document.body.style.overflow = "";
  uncover();
  letGo();
  video.removeAttribute("src");
  video.replaceChildren();
  video.load();
  return told;
}

/**
 * @param {PhoneProgress["state"]} state
 * @returns {Promise<{ finished: boolean }> | undefined}
 */
function report(state) {
  if (!now?.play || !now.begun) return undefined;
  now.reported = Date.now();
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  /** @type {PhoneProgress} */
  const body = {
    session: now.play.session,
    position: video.currentTime,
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
  const mine = now;
  const ended = report("ended");
  if (!mine?.ref || !ended) return;
  mine.begun = false;
  await ended;
  /** @type {PhoneTitle | null} */
  const title = await ask(`/api/title?${new URLSearchParams({ key: mine.key })}`).catch(() => null);
  if (!title || now !== mine || mine.begun || code(title.next) === code(mine.ref)) return;
  const { next } = title;
  let left = NEXT_IN_SECONDS;
  const button = h("button", {
    class: "go",
    type: "button",
    click: () => void start(mine.key, next),
  });
  const label = () => {
    button.textContent = mine.play?.autoNext
      ? `Play ${code(next)} (${left})`
      : `Play ${code(next)}`;
  };
  label();
  playing.prepend(button);
  if (!mine.play?.autoNext) return;
  countdown = setInterval(() => {
    left -= 1;
    label();
    if (left > 0) return;
    clearInterval(countdown);
    void start(mine.key, next);
  }, 1_000);
}

video.addEventListener("playing", () => {
  if (!now?.play) return;
  if (countdown) {
    // They went back into the episode that had ended, so the next one waits.
    clearInterval(countdown);
    countdown = undefined;
    drawPlaying();
  }
  now.begun = true;
  took("playing");
  clearTimeout(startLimit);
  uncover();
  void report("playing");
});
video.addEventListener("timeupdate", () => {
  if (now?.begun && !video.paused && Date.now() - now.reported >= REPORT_EVERY_MS)
    void report("playing");
});
video.addEventListener("pause", () => {
  if (!video.ended) void report("paused");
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

addEventListener("pagehide", () => void report("stopped"));
