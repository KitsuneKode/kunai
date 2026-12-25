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
 * A picture that fades in once it is there, over the plain colour it stands on.
 *
 * @param {string | undefined} src
 * @param {boolean} [soon]
 */
export function picture(src, soon = false) {
  if (!src) return null;
  const image = h("img", { alt: "", loading: soon ? "eager" : "lazy", decoding: "async" });
  image.addEventListener("load", () => image.classList.add("in"));
  image.addEventListener("error", () => image.remove());
  image.src = src;
  return image;
}

const ICONS = {
  back: "M15 5l-7 7 7 7",
  play: "M8 5.5v13l10.5-6.5z",
  done: "M5 12.5l4.5 4.5L19 7.5",
  none: "M7 12h10",
  failed: "M6 6l12 12M18 6L6 18",
};

/** @param {keyof typeof ICONS} name */
export function icon(name) {
  const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  drawing.setAttribute("viewBox", "0 0 24 24");
  drawing.setAttribute("aria-hidden", "true");
  drawing.setAttribute("class", `icon ${name}`);
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", ICONS[name]);
  drawing.append(line);
  return drawing;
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
