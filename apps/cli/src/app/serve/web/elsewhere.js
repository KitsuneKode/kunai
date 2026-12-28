// External destinations. The embedded player cannot open a window, leave the
// page or read Kunai. YouTube searches and links open outside Kunai.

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

/**
 * Build a known YouTube destination. Never forward an arbitrary path or query
 * from a pasted URL to the browser, Android intent or Scriptable bridge.
 * @param {string} input
 */
export function youtubeTarget(input) {
  const text = input.trim();
  if (!text) return null;
  const search = (/** @type {string} */ words) =>
    "https://www.youtube.com/results?search_query=" + encodeURIComponent(words);
  const bare = /^(?:(?:www\.|m\.|music\.)?youtube\.com|youtu\.be)\//i.test(text);
  if (!bare && !/^[a-z][a-z\d+.-]*:\S|^\/\//i.test(text)) return search(text);

  let url;
  try {
    url = new URL(bare ? "https://" + text : text);
  } catch {
    return null;
  }
  if (!["https:", "http:"].includes(url.protocol) || url.port) return null;
  if (url.username || url.password) return null;
  const short = url.hostname === "youtu.be";
  if (
    !short &&
    !["www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname)
  )
    return null;

  const path = url.pathname.split("/").filter(Boolean);
  const [route, value] = path;
  if (!route) return null;
  const params = url.searchParams;
  let id;
  if (short && path.length === 1) id = route;
  else if (short) return null;
  else if (route === "watch" && path.length === 1) id = params.get("v");
  else if (path.length === 2 && ["shorts", "embed", "live"].includes(route)) id = value;
  else if (route === "playlist" && path.length === 1) {
    const list = params.get("list");
    return list && /^[\w-]{10,64}$/.test(list)
      ? "https://www.youtube.com/playlist?list=" + encodeURIComponent(list)
      : null;
  } else if (route === "results" && path.length === 1) {
    const query = params.get("search_query")?.trim();
    return query ? search(query) : null;
  } else if (route === "channel" && path.length === 2 && value && /^UC[\w-]{22}$/.test(value)) {
    return "https://www.youtube.com/channel/" + encodeURIComponent(value);
  } else if (path.length === 1) {
    try {
      const handle = decodeURIComponent(route);
      if (/^@[\p{L}\p{M}\p{N}_.·-]{2,64}$/u.test(handle))
        return "https://www.youtube.com/@" + encodeURIComponent(handle.slice(1));
    } catch {
      return null;
    }
  }
  return id && /^[\w-]{11}$/.test(id)
    ? "https://www.youtube.com/watch?v=" + encodeURIComponent(id)
    : null;
}
