/**
 * The pieces the phone page is drawn from. Nothing here keeps state.
 *
 * @import { PhoneEpisodeRef, PhoneError, PhoneNowPlaying, PhonePlay } from "../phone-types"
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
  /** @param {PhoneError} answer @param {number} [status] */
  constructor(answer, status) {
    super(answer.error);
    this.answer = answer;
    this.status = status;
  }
}

/** @param {unknown} error */
export const message = (error) =>
  error instanceof Error ? error.message : "That did not work. Try again.";

/**
 * Combines multiple abort signals, falling back when `AbortSignal.any` is absent (iOS 17.1).
 *
 * @param {readonly (AbortSignal | null | undefined)[]} signals
 * @returns {AbortSignal}
 */
export function anySignal(signals) {
  const active = signals.filter(/** @returns {s is AbortSignal} */ (s) => Boolean(s));
  if (active.length === 1 && active[0]) return active[0];
  if (typeof AbortSignal.any === "function") return AbortSignal.any(active);
  const controller = new AbortController();
  for (const signal of active) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      return controller.signal;
    }
  }
  const cleanups = active.map((signal) => {
    const onAbort = () => {
      for (const stop of cleanups) stop();
      controller.abort(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    return () => signal.removeEventListener("abort", onAbort);
  });
  return controller.signal;
}

let lastTapToken = "";
let lastTapAt = 0;
const clearTapGuard = () => {
  lastTapToken = "";
};
addEventListener("layersclosed", clearTapGuard);
addEventListener("popstate", clearTapGuard);

/** Prevents accidental double-taps on the same control without delaying taps after dismissal. @param {string} token @param {number} [ms] */
export function guardTap(token, ms = 260) {
  const now = performance.now();
  if (token === lastTapToken && now - lastTapAt < ms) return false;
  lastTapToken = token;
  lastTapAt = now;
  return true;
}

/** @param {PhoneEpisodeRef} ref */
export const code = ({ season, episode }) => `S${season} E${episode}`;

/** @param {number | undefined} value */
export function meter(value) {
  if (!value) return null;
  const fill = h("i");
  fill.style.width = `${Math.round(value * 100)}%`;
  return h("span", { class: value >= 1 ? "meter complete" : "meter" }, fill);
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
  server: "M3 5h18v6H3zM3 14h18v5H3zM7 8h.1M7 16.5h.1",
  folder: "M3 6h7l2 2h9v12H3z",
  pause: "M9 6v12m6-12v12",
  mini: "M3 5h18v14H3zM12 11h6v5h-6z",
  rotate: "M7 3h10v18H7z M3 9V5l-2 2m20 8v4l2-2 M10 18h4",
  fill: "M3 5h18v14H3zM7 13l-2-1 2-1m10 0 2 1-2 1M5 12h5m4 0h5",
  fit: "M3 5h18v14H3zM8 8v8m8-8v8M3 12h3m12 0h3",
  expand: "M4 10V5h5m6 0h5v5m0 4v5h-5m-6 0H4v-5",
  lock: "M6 10h12v11H6zM8 10V7a4 4 0 0 1 8 0v3",
  rewind: "M8 2 4 6l4 4M4 6h9a8 8 0 1 1-8 9",
  advance: "M16 2l4 4-4 4m4-4h-9a8 8 0 1 0 8 9",
  back: "M15 5l-7 7 7 7",
  play: "M8 5.5v13l10.5-6.5z",
  done: "M5 12.5l4.5 4.5L19 7.5",
  none: "M7 12h10",
  failed: "M6 6l12 12M18 6L6 18",
  add: "M12 5v14M5 12h14",
  before: "M18 6l-9 6 9 6zM6 6v12",
  after: "M6 6l9 6-9 6zM18 6v12",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  list: "M7 4h10v16l-5-4-5 4z",
  settings: "M4 8h9M17 8h3M4 16h3M11 16h9M15 5.5v5M9 13.5v5",
  filter: "M4 6h16M7 12h10M10 18h4",
  edit: "M4 20h4l10.5-10.5a2 2 0 0 0-4-4L4 16v4z",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
  download: "M12 3v12M8 11l4 4 4-4M5 19h14",
  share: "M12 3v12M8 7l4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6",
  more: "M6 12a1 1 0 1 0 .01 0M12 12a1 1 0 1 0 .01 0M18 12a1 1 0 1 0 .01 0",
  shuffle: "M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5",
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
 * Makes a button that changes at once and goes back when Kunai says no. A tap
 * waits for the one before it, so the button and Kunai cannot end up apart.
 *
 * @template {HTMLElement} T
 * @param {T} button
 * @param {boolean} on
 * @param {(on: boolean) => void} show
 * @param {(on: boolean) => Promise<unknown>} change
 */
export function flips(button, on, show, change) {
  let busy = false;
  show(on);
  button.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    on = !on;
    show(on);
    try {
      await change(on);
    } catch (error) {
      on = !on;
      show(on);
      const notice = h("p", { class: "bad small", role: "alert" }, message(error));
      button.after(notice);
      setTimeout(() => notice.remove(), 6000);
    }
    busy = false;
  });
  // Retained controls can receive a newer history snapshot while mounted.
  return Object.assign(button, {
    sync(/** @type {boolean} */ value) {
      if (busy || value === on) return;
      on = value;
      show(on);
    },
  });
}

/**
 * Runs `render` (which may replace children inside `container`) while keeping
 * keyboard / TV-remote focus on the matching control (`data-focus-key`), or on
 * an enabled fallback if that control became disabled or disappeared.
 *
 * @param {HTMLElement} container
 * @param {() => void} render
 * @param {readonly string[]} [fallbacks]
 */
export function keepFocus(container, render, fallbacks = []) {
  const active = document.activeElement;
  const focusedKey =
    active instanceof HTMLElement && container.contains(active)
      ? active.getAttribute("data-focus-key")
      : null;
  render();
  if (!focusedKey) return;
  const findEnabled = (/** @type {string} */ key) => {
    for (const node of container.querySelectorAll("[data-focus-key]")) {
      if (
        node instanceof HTMLElement &&
        node.getAttribute("data-focus-key") === key &&
        !node.matches(":disabled") &&
        !node.closest("[hidden],[inert]")
      ) {
        return node;
      }
    }
    return null;
  };
  for (const key of [focusedKey, ...fallbacks]) {
    const target = findEnabled(key);
    if (target) {
      target.focus({ preventScroll: true });
      return;
    }
  }
}
