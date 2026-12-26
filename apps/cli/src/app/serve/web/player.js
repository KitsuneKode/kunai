/**
 * The player over the page: finds a stream, starts it, and says what is happening meanwhile.
 *
 * @import { PhoneAround, PhoneAsked, PhoneAudio, PhoneElsewhere, PhoneEpisodeRef, PhonePlay, PhoneProgress, PhoneSkip, PhoneTitle } from "../phone-types"
 */

import { controls } from "./controls.js";
import { asksOutside, showElsewhere } from "./elsewhere.js";
import { around, episodeList, marksOf } from "./episodes.js";
import { present, sheet, dismiss, dismissAbove } from "./layers.js";
import { code, h, icon, message, need, nowPlaying, picture } from "./parts.js";
import { choice } from "./settings.js";
import { askedList, reportButton } from "./states.js";
import { steady } from "./steady.js";
import { canHelp, loadTrack, playInPieces, wantsPieces } from "./stream.js";
import { app, art, ask, begin, cards, inside, listed, took } from "./talk.js";

const REPORT_EVERY_MS = 10_000;
const START_LIMIT_MS = 30_000;
/** A stream the phone opens by itself starts sooner, or not at all. */
const DIRECT_LIMIT_MS = 15_000;
const LOOK_EVERY_MS = 600;
const SLOW_AFTER_MS = 4_000;
const NEXT_IN_SECONDS = 8;
const MAX_VERSIONS = 4;

const player = need("player", HTMLElement);
const screen = need("screen", HTMLElement);
const video = need("video", HTMLVideoElement);
const cover = need("cover", HTMLElement);
const playing = need("playing", HTMLElement);
const episodes = need("episodes", HTMLElement);
const skip = need("skip", HTMLElement);

const refreshControls = controls(
  video,
  player,
  screen,
  () => {
    if (now?.play) sheet("Playback options", choices(now.play));
  },
  () => {
    if (now?.near.after) void start(now.key, now.near.after);
  },
);
/** Confirmed by a playing event, never by a successful lookup alone. @type {Map<string,string>} */
const worked = new Map();
const SKIPS = { intro: "intro", recap: "recap", credits: "credits", preview: "preview" };

export const isOpen = () => !player.hidden;

/** @type {{ key: string, ref: PhoneEpisodeRef | undefined, play: PhonePlay | null, versions: number, reported: number, begun: boolean, unsupported: boolean, pieces: boolean, asked: Map<string, PhoneAsked>, work: AbortController, audio: PhoneAudio | undefined, source: string | undefined, skips: readonly PhoneSkip[], skipped: Set<PhoneSkip>, at: number, wanted: boolean, reopened: boolean, near: PhoneAround, whole: AbortController, outside: (PhoneElsewhere & { at: number, duration: number }) | null } | null} */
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
  screen.classList.add("covered-video");
  const image = now ? (art.get(now.key) ?? cards.get(now.key)?.poster) : undefined;
  // The same picture stays put while the words under it change.
  const old = cover.querySelector("img");
  const still = old && old.getAttribute("src") === image ? old : picture(image, true);
  cover.replaceChildren(...(still ? [still] : []), mark, h("p", {}, words));
}

function uncover() {
  screen.classList.remove("covered-video");
  cover.replaceChildren();
}

/** Where they are. A video that broke, or has yet to start, says 0, which is not where they were. */
const place = () =>
  now?.outside?.at ?? (video.readyState > 0 && now?.begun ? video.currentTime : (now?.at ?? 0));

/**
 * What the phone's own previous and next buttons do. Left alone, they would
 * still lead to the series that played before this film.
 *
 * @param {(() => void) | null} before
 * @param {(() => void) | null} after
 */
function neighbours(before, after) {
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.setActionHandler("previoustrack", before);
  navigator.mediaSession.setActionHandler("nexttrack", after);
}

/** Follows which sources Kunai is asking, until it has an answer.
 * @param {AbortSignal} signal
 * @param {number | undefined} from
 */
function watchSearch(signal, from) {
  const mine = now;
  // A slow status endpoint must not suppress the fallback. Leave focused controls mounted.
  const slow = setTimeout(() => {
    if (signal.aborted || !mine || now !== mine || mine.play) return;
    for (const item of playing.querySelectorAll("[data-wait]")) item.removeAttribute("hidden");
  }, SLOW_AFTER_MS);
  signal.addEventListener("abort", () => clearTimeout(slow), { once: true });
  // A stalled status request must not leave Cancel as the only action indefinitely.
  clearTimeout(startLimit);
  startLimit = setTimeout(() => {
    if (!mine || signal.aborted || now !== mine || mine.play) return;
    mine.work.abort();
    // A remembered or manually chosen source gets one automatic fallback, at the same second.
    if (mine.source) return void find(from, false, true);
    fail("No source started in 45 seconds. Check your connection and try again.");
  }, 45_000);
  const look = async () => {
    const found = await ask("/api/asked", undefined, signal).catch(() => null);
    if (signal.aborted || now !== mine || !mine || mine.play) return;
    /** @type {readonly PhoneAsked[]} */
    const asked = found?.asked ?? [];
    for (const one of asked) {
      if (mine.asked.get(one.source)?.state !== one.state) took(`${one.source}: ${one.state}`);
      mine.asked.set(one.source, one);
    }
    const details = playing.querySelector("details");
    if (details && mine.asked.size) {
      details.hidden = false;
      details.querySelector(".asked")?.replaceWith(askedList([...mine.asked.values()]));
    }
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
  clearInterval(countdown);
  clearTimeout(startLimit);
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
    wanted: false,
    reopened: false,
    whole: new AbortController(),
    outside: null,
  };
  begin([cards.get(key)?.title ?? key, ref && code(ref)].filter(Boolean).join(" "));
  await find(from, Boolean(now.source));
}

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
  const { key, ref } = mine;
  const previous = mine.play;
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
  skip.replaceChildren();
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
  watchSearch(work.signal, from);
  try {
    // From the last home, a title can be tapped before Kunai has listed it again.
    await listed();
    if (now !== mine || work.signal.aborted) return;
    /** @type {PhonePlay} */
    const play = await ask(
      "/api/play",
      { key, season: ref?.season, episode: ref?.episode, start: from, failed, source, audio },
      work.signal,
    );
    if (now !== mine || work.signal.aborted) return;
    clearTimeout(looking);
    took(`${play.source} answered: ${play.kind}${play.direct ? ", opens alone" : ""}`);
    mine.play = play;
    mine.at = play.start;
    mine.reopened = false;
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
  clearTimeout(looking);
  clearTimeout(startLimit);
  try {
    /** @type {PhoneElsewhere} */
    const found = await ask("/api/elsewhere", asksOutside(mine), work.signal);
    if (now !== mine || work.signal.aborted) return;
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
      drawPlaying();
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
  if (!now?.play || now.begun) return;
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
  video.removeAttribute("src");
  video.replaceChildren();
  video.load();
}

/** @param {string} words */
function fail(words) {
  dismissAbove(player);
  now?.work.abort();
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  clearTimeout(startLimit);
  clearTimeout(looking);
  app?.closed();
  unload();
  if (navigator.onLine === false) words = "Your phone is offline. Connect it and try again.";
  took(words);
  show("Did not play", icon("failed"));
  // One that had not answered yet did not say that it has nothing.
  for (const [name, { state }] of now?.asked ?? []) if (state === "asking") now?.asked.delete(name);
  drawPlaying(words);
}

/** @param {PhonePlay} play */
async function findSkips(play) {
  const words = new URLSearchParams({ session: play.session });
  const found = await ask(`/api/skips?${words}`, undefined, now?.work.signal).catch(() => null);
  if (now?.play === play && found) now.skips = found.skips;
}

/** @type {PhoneSkip | undefined} */
let offered;

/** Jumps over an intro when the settings say so, and offers to when they do not. */
function offerSkip() {
  if (!now?.begun) return;
  const at = video.currentTime;
  const part = now.skips.find(({ from, to }) => at > 0.5 && at >= from && at < to - 1);
  if (part?.alone && !now.skipped.has(part)) {
    // Once only: whoever goes back into it wants to see it.
    now.skipped.add(part);
    video.currentTime = part.to;
    return;
  }
  const name = part ? `Skip ${SKIPS[part.kind]}` : "";
  if (skip.textContent === name && offered === part) return;
  offered = part;
  skip.replaceChildren(
    part
      ? h(
          "button",
          { class: "quiet", type: "button", click: () => (video.currentTime = part.to) },
          name,
        )
      : "",
  );
}

/** Fills in what is around this episode, once the video itself no longer needs the line. */
async function findEpisodes() {
  const mine = now;
  if (!mine?.ref || episodes.firstChild) return;
  const { key, ref, whole } = mine;
  const { signal } = whole;
  /** @type {PhoneTitle | null} */
  const title = await ask(`/api/title?${new URLSearchParams({ key })}`, undefined, signal).catch(
    () => null,
  );
  if (!title || now !== mine || episodes.firstChild) return;
  const { seasons } = title;
  episodes.replaceChildren(
    episodeList({
      key,
      seasons,
      at: ref,
      playing: true,
      choose: (episode) => void start(key, episode),
      signal,
    }),
  );
  const look = async () => {
    mine.near = await around(key, ref, signal).catch(() => mine.near);
    if (now !== mine) return;
    // Once the video has ended, the offer of the next one stands there.
    if (mine.begun) drawPlaying();
    const { before, after } = mine.near;
    neighbours(
      before ? () => void start(key, before) : null,
      after ? () => void start(key, after) : null,
    );
  };
  await look();
  // What is filler can take a moment to look up, and may move the next one.
  const found = await marksOf(key, signal).catch(() => null);
  if (found && found.marks.length > 0) await look();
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
  void find(at, true);
}

/** @param {PhonePlay} play */
function choices(play) {
  const audioTracks =
    /** @type {{audioTracks?: ArrayLike<{label:string,language:string,enabled:boolean}>}} */ (video)
      .audioTracks;
  const embedded = Array.from(audioTracks ?? []);
  const tracks = [...video.textTracks];
  const shown = tracks.findIndex(({ mode }) => mode === "showing");
  const chosen = video.readyState > 0 ? shown : play.showSubtitles ? 0 : -1;
  // After the ones Kunai found come those the film brings itself.
  const names = tracks.flatMap(({ kind, label, language }, index) =>
    kind === "metadata" || kind === "chapters"
      ? []
      : [
          /** @type {const} */ ([
            String(index),
            play.subtitles[index]?.label || label || language || "In the video",
          ]),
        ],
  );
  return h(
    "div",
    { class: "choices" },
    names.length > 0
      ? choice("Subtitles", String(chosen), [["-1", "Off"], ...names], (value) => {
          for (const [index, track] of [...video.textTracks].entries()) {
            if (track.kind !== "metadata")
              track.mode = index === Number(value) ? "showing" : "disabled";
          }
        })
      : null,
    embedded.length > 1
      ? choice(
          "Audio track",
          String(embedded.findIndex((track) => track.enabled)),
          embedded.map((track, index) => [
            String(index),
            track.label || track.language || "Track " + (index + 1),
          ]),
          (value) => embedded.forEach((track, index) => (track.enabled = index === Number(value))),
        )
      : null,
    play.audio
      ? choice(
          "Audio",
          play.audio,
          [
            ["original", "Japanese"],
            ["dub", "English dub"],
          ],
          (audio) => pick({ audio: audio === "dub" ? "dub" : "original" }),
        )
      : null,
    play.sources.length > 1
      ? choice(
          "Source",
          play.sourceId,
          play.sources.map(
            ({ id, name }) =>
              /** @type {const} */ ([
                id,
                worked.get(now?.key ?? "") === id ? name + " · Played" : name,
              ]),
          ),
          (source) => pick({ source }),
        )
      : null,
    choice(
      "Speed",
      String(video.playbackRate),
      [0.75, 1, 1.25, 1.5, 2].map(
        (rate) => /** @type {const} */ ([String(rate), rate === 1 ? "Normal" : `${rate} times`]),
      ),
      (rate) => {
        video.defaultPlaybackRate = video.playbackRate = Number(rate);
      },
    ),
    h(
      "button",
      {
        class: "quiet",
        click: swap,
      },
      "Try another version",
    ),
  );
}

/** @param {string} [trouble] */
function drawPlaying(trouble) {
  if (!now) return;
  const { key, ref, play, asked, near, audio, outside } = now;
  const { before, after } = near;
  refreshControls(Boolean(after && play && !trouble));
  const title = play?.title ?? cards.get(key)?.title ?? "";
  const from = outside ? new URL(outside.address).host : play?.source;
  const detail = [play?.detail ?? (ref && code(ref)), from && `from ${from}`];
  const list = (play || outside) && !trouble ? [] : [...asked.values()];
  // The Android app lends its page a bridge, which every frame in it could call.
  const pending = !play && !outside && !trouble;
  const mayLeave = !app && !play && !outside;
  const expanded = playing.querySelector("details")?.open;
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
      mayLeave &&
        h(
          "button",
          {
            class: "quiet",
            type: "button",
            hidden: pending,
            "data-wait": pending,
            click: () => void playOutside(),
          },
          "Use the web player",
        ),
      outside &&
        h(
          "button",
          { class: "quiet", type: "button", click: () => void start(key, ref, place()) },
          "Find a stream instead",
        ),
      !trouble &&
        before &&
        h(
          "button",
          { class: "quiet", type: "button", click: () => void start(key, before) },
          icon("before"),
          code(before),
        ),
      !trouble &&
        after &&
        h(
          "button",
          { class: "quiet", type: "button", click: () => void start(key, after) },
          code(after),
          icon("after"),
        ),

      h(
        "button",
        { class: "quiet", type: "button", click: dismiss },
        play || outside || trouble ? "Close" : "Cancel",
      ),
    ),
    ...(trouble ? [] : skipNote(key, near)),
    play && !trouble && audio === "dub" && play.audio === "original"
      ? h("p", { class: "small" }, "No dub found here, so this is the original.")
      : "",
    play && !trouble
      ? h(
          "button",
          { class: "quiet options-button", click: () => sheet("Playback options", choices(play)) },
          icon("settings"),
          "Playback options",
        )
      : "",
    pending || list.length > 0 || trouble
      ? h(
          "details",
          { open: expanded, hidden: pending && !list.length },
          h("summary", {}, "Source details"),
          (pending || list.length > 0) && askedList(list),
          trouble && reportButton(),
        )
      : "",
    mayLeave || outside
      ? h(
          "p",
          { class: "small dim", hidden: pending, "data-wait": pending },
          "The web player is a page from vidora.ac. Its picture and subtitle settings are its own.",
        )
      : "",
    pending
      ? h(
          "p",
          { class: "small dim", role: "status", hidden: true, "data-wait": true },
          "Still looking. Some sources are slow to answer.",
        )
      : "",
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

/** It played and then stopped: the same stream once more from here, and then another version. */
function goOn() {
  if (!now?.play || mend(place())) return;
  if (!now.pieces || now.reopened) return swap();
  now.reopened = true;
  show("Loading");
  void openInPieces(now.play, place());
}

/** Someone watching a bad copy asks for a different one and keeps their place. */
function swap() {
  if (!now?.play) return;
  const at = place();
  void report("stopped");
  video.pause();
  now.versions = 0;
  void find(at);
}

export function close() {
  const told = report("stopped");
  const key = now?.key;
  if (told) void told.then(() => dispatchEvent(new CustomEvent("librarychange", { detail: key })));
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  app?.closed();
  now?.work.abort();
  now?.whole.abort();
  now = null;
  episodes.replaceChildren();
  skip.replaceChildren();
  clearTimeout(startLimit);
  clearInterval(countdown);
  clearTimeout(looking);
  player.hidden = true;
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

/** What Next goes past, and the way to watch it all the same. @param {string} key @param {PhoneAround} near */
function skipNote(key, { note, skipped, mark, after }) {
  const said =
    note ?? (mark && after ? `${code(after)} is ${mark === "recap" ? "a recap" : mark}` : "");
  return [
    said ? h("p", { class: "small dim" }, said) : "",
    skipped
      ? h(
          "button",
          { class: "quiet", type: "button", click: () => void start(key, skipped) },
          `Play ${code(skipped)}`,
        )
      : "",
  ];
}

async function offerNext() {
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
  let left = NEXT_IN_SECONDS;
  const button = h("button", {
    class: "go",
    type: "button",
    click: () => void start(mine.key, next),
  });
  const label = () => {
    button.textContent = (mine.outside ?? mine.play)?.autoNext
      ? `Play ${code(next)} (${left})`
      : `Play ${code(next)}`;
  };
  label();
  playing.prepend(button);
  if (!(mine.outside ?? mine.play)?.autoNext) return;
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
  worked.set(now.key, now.play.sourceId);
  now.begun = true;
  now.wanted = true;
  took("playing");
  clearTimeout(startLimit);
  uncover();
  void report("playing");
  void findEpisodes();
});
video.addEventListener("timeupdate", offerSkip);
video.addEventListener("timeupdate", () => {
  // While it jumps, the new place is not a place they watched up to.
  if (now?.begun && !video.paused && !video.seeking && Date.now() - now.reported >= REPORT_EVERY_MS)
    void report("playing");
});
video.addEventListener("pause", () => {
  // Taking a stream apart to mend it pauses the video too, and nobody asked for that.
  if (now && video.readyState > 0) now.wanted = false;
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

const look = steady(video, {
  waiting: () => show("Loading"),
  moving: uncover,
  stuck() {
    took("the video stood still");
    goOn();
  },
});
setInterval(() => {
  if (now?.begun && video.readyState > 0) now.at = video.currentTime;
  look(Boolean(now?.begun && now.wanted && !now.outside && !video.ended));
}, 1_000);

addEventListener("pagehide", () => void report("stopped"));
