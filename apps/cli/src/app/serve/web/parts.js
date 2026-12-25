/**
 * The pieces the phone page is drawn from. Nothing here keeps state.
 *
 * @import { PhoneEpisode, PhoneEpisodeRef, PhoneError, PhoneNowPlaying, PhonePlay } from "../phone-types"
 */

/**
 * @template {Element} T
 * @param {string} id
 * @param {new () => T} type
 */
export function need(id, type) {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`The page has no ${id}`);
  return found;
}

/**
 * One element. Text only ever becomes text, so a title cannot be markup.
 *
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Record<string, string | boolean | EventListener | undefined>} [props]
 * @param {(Node | string | undefined | null | false)[]} children
 */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === "function") node.addEventListener(name, value);
    else if (value === true) node.setAttribute(name, "");
    else if (typeof value === "string") node.setAttribute(name, value);
  }
  node.append(
    ...children.filter((child) => child !== undefined && child !== null && child !== false),
  );
  return node;
}

export class Refused extends Error {
  /** @param {PhoneError} answer */
  constructor(answer) {
    super(answer.error);
    this.answer = answer;
  }
}

/** @param {unknown} error */
export const message = (error) =>
  error instanceof Error ? error.message : "That did not work. Try again.";

/** @param {PhoneEpisodeRef} ref */
export const code = ({ season, episode }) => `S${season} E${episode}`;

/** @param {number | undefined} value */
export function meter(value) {
  if (!value) return null;
  const fill = h("i");
  fill.style.width = `${Math.round(value * 100)}%`;
  return h("span", { class: "meter" }, fill);
}

/**
 * @param {string | undefined} src
 * @param {boolean} [soon]
 */
export function picture(src, soon = false) {
  if (!src) return null;
  const image = h("img", { src, alt: "", loading: soon ? "eager" : "lazy", decoding: "async" });
  image.addEventListener("error", () => image.remove());
  return image;
}

/** @param {number} seconds */
export function clock(seconds) {
  const whole = Math.floor(seconds);
  const parts = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  const shown = parts[0] ? parts : parts.slice(1);
  return shown
    .map((part, index) => (index === 0 ? String(part) : String(part).padStart(2, "0")))
    .join(":");
}

/**
 * @param {PhoneEpisode} episode
 * @param {() => void} click
 */
export function episodeButton(episode, click) {
  const facts = [
    episode.finished ? "Watched" : undefined,
    episode.minutes ? `${episode.minutes} min` : undefined,
  ].filter((fact) => fact !== undefined);
  return h(
    "button",
    { class: "episode", type: "button", click },
    h(
      "span",
      { class: "still" },
      String(episode.episode),
      picture(episode.still),
      meter(episode.progress),
    ),
    h(
      "span",
      {},
      h("strong", {}, `${episode.episode}. ${episode.name}`),
      facts.length > 0 && h("small", { class: "dim small" }, facts.join(", ")),
    ),
  );
}

/**
 * What the app shows about the video on its lock screen controls.
 *
 * @param {PhonePlay} play
 * @param {HTMLVideoElement} video
 * @returns {PhoneNowPlaying}
 */
export function nowPlaying({ title, detail, poster }, video) {
  return {
    title,
    detail,
    poster,
    paused: video.paused,
    position: video.currentTime,
    duration: Number.isFinite(video.duration) ? video.duration : 0,
    width: video.videoWidth,
    height: video.videoHeight,
  };
}

/**
 * @param {string} words
 * @param {() => void} again
 */
export function problem(words, again) {
  for (const old of document.querySelectorAll("#view .note")) old.remove();
  return h(
    "div",
    { class: "note", role: "alert" },
    h("p", {}, words),
    h("button", { class: "quiet", type: "button", click: again }, "Try again"),
  );
}
