// Another site's player, for a title no source has a playable stream for. It sits in a
// closed box: it can open no window, leave no page and read nothing of Kunai.

/**
 * @typedef {{ event: "play" | "pause" | "seeked" | "ended" | "timeupdate", at: number, duration: number }} Heard
 */

const EVENTS = /** @type {const} */ (["play", "pause", "seeked", "ended", "timeupdate"]);
const seconds = (/** @type {unknown} */ value) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;

/**
 * What a message from the player says, or null when it is not one Kunai knows.
 *
 * @param {unknown} data
 * @returns {Heard | null}
 */
export function heardFrom(data) {
  if (typeof data !== "object" || data === null) return null;
  const { type, data: told } = /** @type {{ type?: unknown, data?: unknown }} */ (data);
  if (type !== "PLAYER_EVENT" || typeof told !== "object" || told === null) return null;
  const { event, currentTime, duration } = /** @type {Record<string, unknown>} */ (told);
  const known = EVENTS.find((name) => name === event);
  return known ? { event: known, at: seconds(currentTime), duration: seconds(duration) } : null;
}

/**
 * @param {HTMLElement} parent
 * @param {string} address
 * @param {(heard: Heard) => void} tell
 * @returns {() => void} Takes it away again.
 */
export function showElsewhere(parent, address, tell) {
  const { origin, host } = new URL(address);
  const frame = document.createElement("iframe");
  frame.title = `Player from ${host}`;
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.allow = "autoplay; fullscreen; picture-in-picture; encrypted-media";
  frame.referrerPolicy = "no-referrer";
  frame.src = address;
  const listen = (/** @type {MessageEvent} */ message) => {
    if (message.origin !== origin || message.source !== frame.contentWindow) return;
    const heard = heardFrom(message.data);
    if (heard) tell(heard);
  };
  addEventListener("message", listen);
  parent.append(frame);
  return () => {
    removeEventListener("message", listen);
    frame.remove();
  };
}

/**
 * What the page asks Kunai to find the other player.
 *
 * @param {{ key: string, ref?: import("../phone-types").PhoneEpisodeRef, at: number, audio?: import("../phone-types").PhoneAudio }} playing
 */
export const asksOutside = ({ key, ref, at, audio }) => ({
  key,
  season: ref?.season,
  episode: ref?.episode,
  start: at || undefined,
  audio,
});
