/**
 * Intro/credit skips, the player's episode list, and the next-episode countdown.
 *
 * @import { PhoneAround, PhoneEpisodeRef, PhoneSkip, PhoneTitle } from "../phone-types"
 */

import { row } from "./cards.js";
import { neighbours } from "./controls.js";
import { around, episodeList, marksOf } from "./episodes.js";
import { code, h } from "./parts.js";
import { ask, similarByKey, summaries } from "./talk.js";

const NEXT_IN_SECONDS = 8;
const SKIPS = { intro: "intro", recap: "recap", credits: "credits", preview: "preview" };

/**
 * Fetches community skip markers for an active playback session.
 *
 * @param {string} session
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<readonly PhoneSkip[] | null>}
 */
export async function fetchSkips(session, signal) {
  const words = new URLSearchParams({ session });
  const found = await ask(`/api/skips?${words}`, undefined, signal).catch(() => null);
  return found?.skips ?? null;
}

/**
 * Jumps over an intro when the settings say so, and offers a button when they do not.
 *
 * @param {HTMLElement} skipEl
 */
export function createSkipOffer(skipEl) {
  /** @type {PhoneSkip | undefined} */
  let offered;

  return {
    reset() {
      offered = undefined;
      skipEl.replaceChildren();
    },
    /**
     * @param {{ begun: boolean, skips: readonly PhoneSkip[], skipped: Set<PhoneSkip> } | null} state
     * @param {HTMLVideoElement} video
     */
    update(state, video) {
      if (!state?.begun) return;
      const at = video.currentTime;
      const part = state.skips.find(({ from, to }) => at > 0.5 && at >= from && at < to - 1);
      if (part?.alone && !state.skipped.has(part)) {
        // Once only: whoever goes back into it wants to see it.
        state.skipped.add(part);
        video.currentTime = part.to;
        return;
      }
      const name = part ? `Skip ${SKIPS[part.kind]}` : "";
      if (skipEl.textContent === name && offered === part) return;
      offered = part;
      skipEl.replaceChildren(
        part
          ? h(
              "button",
              { class: "quiet", type: "button", click: () => (video.currentTime = part.to) },
              name,
            )
          : "",
      );
    },
  };
}

/**
 * What Next goes past, and the way to watch it all the same.
 *
 * @param {string} key
 * @param {PhoneAround} near
 * @param {(key: string, ref: PhoneEpisodeRef) => void} onStart
 */
export function skipNote(key, { note, skipped, mark, after }, onStart) {
  const said =
    note ?? (mark && after ? `${code(after)} is ${mark === "recap" ? "a recap" : mark}` : "");
  return [
    said ? h("p", { class: "small dim" }, said) : "",
    skipped
      ? h(
          "button",
          { class: "quiet", type: "button", click: () => onStart(key, skipped) },
          `Play ${code(skipped)}`,
        )
      : "",
  ];
}

/**
 * Fills the area below a film's title in portrait using only data the page already fetched.
 *
 * @param {string} key
 * @param {HTMLElement} host
 */
export function fillFilmBody(key, host) {
  const overview = summaries.get(key);
  const similar = similarByKey.get(key);
  const nodes = [];
  if (overview) {
    nodes.push(h("section", { class: "player-about" }, h("p", { class: "dim synopsis" }, overview)));
  }
  if (similar && similar.length > 0) {
    nodes.push(row("More like this", similar));
  }
  if (nodes.length > 0) host.replaceChildren(...nodes);
}

/**
 * Fills in what is around this episode, once the video itself no longer needs the line.
 *
 * @param {{
 *   key: string,
 *   ref: PhoneEpisodeRef,
 *   signal: AbortSignal,
 *   episodesEl: HTMLElement,
 *   isCurrent: () => boolean,
 *   getNear: () => PhoneAround,
 *   onStart: (key: string, ref: PhoneEpisodeRef) => void,
 *   onNear: (near: PhoneAround) => void,
 * }} input
 */
export async function loadEpisodeRail(input) {
  const { key, ref, signal, episodesEl, isCurrent, getNear, onStart, onNear } = input;
  if (episodesEl.firstChild) return;
  /** @type {PhoneTitle | null} */
  const title = await ask(`/api/title?${new URLSearchParams({ key })}`, undefined, signal).catch(
    () => null,
  );
  if (!title || !isCurrent() || episodesEl.firstChild) return;
  episodesEl.replaceChildren(
    h("h3", {}, "Episodes"),
    episodeList({
      key,
      seasons: title.seasons,
      at: ref,
      playing: true,
      choose: (episode) => onStart(key, episode),
      signal,
    }),
  );
  const look = async () => {
    const near = await around(key, ref, signal).catch(() => getNear());
    if (!isCurrent()) return;
    onNear(near);
    const { before, after } = near;
    neighbours(
      before ? () => onStart(key, before) : null,
      after ? () => onStart(key, after) : null,
    );
  };
  await look();
  // What is filler can take a moment to look up, and may move the next one.
  const found = await marksOf(key, signal).catch(() => null);
  if (found && found.marks.length > 0) await look();
}

/**
 * Shows the Next episode button and starts the autoplay countdown when allowed.
 *
 * @param {{
 *   key: string,
 *   next: PhoneEpisodeRef,
 *   playingEl: HTMLElement,
 *   screen: HTMLElement,
 *   stopAfter: boolean,
 *   autoNext: boolean,
 *   onStart: (key: string, ref: PhoneEpisodeRef) => void,
 * }} input
 * @returns {(() => void) | undefined}
 */
export function startNextCountdown({ key, next, playingEl, screen, stopAfter, autoNext, onStart }) {
  if (stopAfter) {
    playingEl.prepend(
      h("p", { class: "small dim", role: "status" }, "Stopped after this episode."),
    );
    return;
  }
  if (!autoNext) return;
  let left = NEXT_IN_SECONDS;
  const button = h("button", {
    class: "go",
    type: "button",
    click: () => onStart(key, next),
  });
  const cancel = h(
    "button",
    {
      class: "quiet",
      type: "button",
      "aria-label": "Cancel autoplay",
      click: () => stop(),
    },
    "Cancel",
  );
  const panel = h("div", { class: "countdown" }, button, cancel);
  const label = () => {
    button.textContent = `Play ${code(next)} (${left})`;
  };
  label();
  screen.classList.add("counting");
  screen.append(panel);
  const timer = setInterval(() => {
    if (document.hidden) return;
    left -= 1;
    label();
    if (left > 0) return;
    stop();
    onStart(key, next);
  }, 1_000);
  function stop() {
    clearInterval(timer);
    panel.remove();
    screen.classList.remove("counting");
  }
  return stop;
}
