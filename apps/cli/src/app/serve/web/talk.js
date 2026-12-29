/**
 * How the phone page asks Kunai for things, what it has heard so far, and the
 * steps it keeps for a report.
 *
 * @import { PhoneApp, PhoneCard, PhoneHome, PhoneInside } from "../phone-types"
 */

import { anySignal, Refused } from "./parts.js";

/** On an iPhone all of Kunai runs inside this page, so there is no computer to lose. */
export const inside = "KunaiInside" in globalThis;
/** The Android app around this page. A browser has none. */
export const app = /** @type {{ KunaiApp?: PhoneApp }} */ (/** @type {unknown} */ (globalThis))
  .KunaiApp;

/** A trailer is on another site, so it opens there. @param {string} address @returns {Promise<string | null>} */
export async function openOutside(address) {
  const { KunaiInside } = /** @type {{ KunaiInside?: PhoneInside }} */ (globalThis);
  if (!KunaiInside) {
    open(address, "_blank", "noopener");
    return null;
  }
  try {
    await KunaiInside.openOutside(address);
    return null;
  } catch (error) {
    return error instanceof Error && error.message
      ? error.message
      : "Could not open that link outside Kunai.";
  }
}

const HOME = "kunai-home";

/** Titles seen so far, so the next screen can be drawn before Kunai answers. @type {Map<string, PhoneCard>} */
export const cards = new Map();

/** The wide picture of a title that was opened, for the player. @type {Map<string, string>} */
export const art = new Map();

/** Cached title summaries so portrait film playback needs no extra request. @type {Map<string, string>} */
export const summaries = new Map();

/** Recommendations already fetched by the title page. @type {Map<string, readonly PhoneCard[]>} */
export const similarCards = new Map();

/** What the page does when it is not connected. `app.js` fills it in. */
export const unpaired = { show: () => {} };

const ASK_TIMEOUT_MS = 10_000;
/** Endpoints with their own longer deadlines or fire-and-forget semantics. */
const NO_TIMEOUT_PATHS = new Set([
  "/api/play",
  "/api/elsewhere",
  "/api/ready",
  "/api/progress",
  "/api/release",
  "/api/subtitles",
  "/api/downloads/add",
  "/api/sync/connect",
]);

function noAnswer() {
  if (navigator.onLine === false) return "Your phone is offline. Connect it and try again.";
  return inside || app
    ? "Kunai did not answer. Close it and open it again."
    : "Kunai did not answer. Check that it is still running and that you are on the same Wi-Fi.";
}

function timedOutAnswer() {
  if (navigator.onLine === false) return "Your phone is offline. Connect it and try again.";
  return inside || app
    ? "Taking too long to load. Check your connection and try again."
    : "Kunai took too long to answer. Check your connection and try again.";
}

/**
 * @param {string} path
 * @param {object} [body]
 * @param {AbortSignal} [signal]
 * @param {number} [timeoutMs]
 */
export async function ask(path, body, signal, timeoutMs) {
  const basePath = path.split("?")[0] ?? path;
  const limitMs = timeoutMs ?? (NO_TIMEOUT_PATHS.has(basePath) ? 0 : ASK_TIMEOUT_MS);
  const timer = limitMs > 0 ? new AbortController() : null;
  let timedOut = false;
  const limit = timer
    ? setTimeout(() => {
        timedOut = true;
        timer.abort();
      }, limitMs)
    : undefined;
  const requestSignal = timer ? anySignal([signal, timer.signal]) : (signal ?? null);
  let answer;
  try {
    answer = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: body ? { "content-type": "application/json" } : {},
      body: body && JSON.stringify(body),
      signal: requestSignal,
      // Where you stopped still arrives when the page closes.
      keepalive: path === "/api/progress" || path === "/api/release",
    });
  } catch (error) {
    clearTimeout(limit);
    if (signal?.aborted) throw error;
    if (timedOut) throw new Refused({ error: timedOutAnswer() });
    throw new Refused({ error: noAnswer() });
  }
  const value = await answer
    .json()
    .catch(() => ({ error: "Kunai sent something this page could not read." }))
    .finally(() => clearTimeout(limit));
  if (answer.ok) {
    const queueAdd = path === "/api/queue" && body && "action" in body && body.action === "add";
    if (path === "/api/save" || path === "/api/favorite" || queueAdd)
      dispatchEvent(new Event("librarychange"));
    if (
      (path === "/api/watched" || path === "/api/watched-bulk" || path === "/api/watched-undo") &&
      body &&
      "key" in body
    )
      dispatchEvent(new CustomEvent("librarychange", { detail: body.key }));
    return value;
  }
  if (value.pair) unpaired.show();
  throw new Refused(value, answer.status);
}

/* The last home, so a start does not begin with an empty screen. */

/** @type {{ last: PhoneHome | null, coming: Promise<unknown>, here: boolean }} */
const home = { last: null, coming: Promise.resolve(), here: true };

/** Only an app keeps it: a browser may be someone else's. */
export function lastHome() {
  if (home.last || !(inside || app)) return home.last;
  try {
    home.last = JSON.parse(localStorage.getItem(HOME) ?? "null");
  } catch {
    // Without it the start only looks emptier.
  }
  return home.last;
}

/** @type {Promise<PhoneHome | null>} */
let local = Promise.resolve(null);

/**
 * @param {(home: PhoneHome) => void} [showLocal]
 * @returns {Promise<PhoneHome>}
 */
export function newHome(showLocal) {
  let pending = true;
  if (inside) {
    local = ask("/api/local-home")
      .then((found) => (found?.rows?.length ? found : null))
      .catch(() => null);
    void local.then((rows) =>
      rows && pending && home.coming === done ? showLocal?.(rows) : undefined,
    );
  }
  const coming = ask("/api/home").then((/** @type {PhoneHome} */ found) => {
    // One without its popular titles would hide the good one next time.
    if (!found.failed) home.last = found;
    try {
      if ((inside || app) && !found.failed) localStorage.setItem(HOME, JSON.stringify(found));
    } catch {
      // A phone may keep nothing for the page.
    }
    return found;
  });
  home.here = false;
  function finish() {
    pending = false;
    if (home.coming === done) home.here = true;
  }
  const done = coming.then(finish, finish);
  home.coming = done;
  return coming;
}

/**
 * Fetches a raw response with the same timeout and offline/error wording as `ask`.
 *
 * @param {string} path
 * @param {AbortSignal} [signal]
 * @param {number} [timeoutMs]
 */
export async function askRaw(path, signal, timeoutMs = ASK_TIMEOUT_MS) {
  const timer = timeoutMs > 0 ? new AbortController() : null;
  let timedOut = false;
  const limit = timer
    ? setTimeout(() => {
        timedOut = true;
        timer.abort();
      }, timeoutMs)
    : undefined;
  const requestSignal = timer ? anySignal([signal, timer.signal]) : (signal ?? null);
  try {
    const answer = await fetch(path, { signal: requestSignal });
    clearTimeout(limit);
    return answer;
  } catch (error) {
    clearTimeout(limit);
    if (signal?.aborted) throw error;
    if (timedOut) throw new Refused({ error: timedOutAnswer() });
    throw new Refused({ error: noAnswer() });
  }
}

/** @template T @param {Promise<T>} promise @param {AbortSignal} [signal] @returns {Promise<T>} */
function waitWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted)
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
        return undefined;
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** Kunai knows a title once it has listed it, and the last home is drawn before that. */
/** @param {string} [key] @param {AbortSignal} [signal] */
export async function listed(key, signal) {
  if (inside && key) {
    const saved = await waitWithSignal(local, signal);
    if (saved?.rows.some((row) => row.cards.some((card) => card.key === key))) return;
  }
  await waitWithSignal(home.coming, signal);
}

/**
 * Asks about a title at once, and again when Kunai has listed it: most are known long
 * before the whole home is here. One deadline covers both tries and waiting on Home.
 *
 * @param {string} path @param {AbortSignal} signal @param {number} [timeoutMs]
 */
export async function askKnown(path, signal, timeoutMs = ASK_TIMEOUT_MS) {
  const deadline = performance.now() + timeoutMs;
  try {
    return await ask(path, undefined, signal, timeoutMs);
  } catch (error) {
    if (signal.aborted || home.here || !(error instanceof Refused && error.status === 404))
      throw error;
    const leftForHome = Math.ceil(deadline - performance.now());
    if (leftForHome <= 0) throw new Refused({ error: timedOutAnswer() });
    const timer = new AbortController();
    let timedOut = false;
    const limit = setTimeout(() => {
      timedOut = true;
      timer.abort();
    }, leftForHome);
    try {
      await listed(undefined, anySignal([signal, timer.signal]));
    } catch (waitError) {
      if (signal.aborted) throw waitError;
      if (timedOut) throw new Refused({ error: timedOutAnswer() });
      throw waitError;
    } finally {
      clearTimeout(limit);
    }
    const leftForRetry = Math.ceil(deadline - performance.now());
    if (leftForRetry <= 0) throw new Refused({ error: timedOutAnswer() });
    return ask(path, undefined, signal, leftForRetry);
  }
}

/* Steps, for a report. They never leave the phone unless someone copies them. */

/** @type {{ since: number, steps: string[], last: string }} */
const diary = { since: 0, steps: [], last: "" };

/** @param {string} title */
export function begin(title) {
  diary.since = performance.now();
  diary.steps = [title];
  diary.last = "";
}

/** @param {string} step */
export function took(step) {
  if (step === diary.last || diary.steps.length > 60) return;
  diary.last = step;
  diary.steps.push(`${((performance.now() - diary.since) / 1_000).toFixed(1)} s ${step}`);
}

export function report() {
  const where = inside ? "Kunai for iPhone" : app ? "Kunai for Android" : "Kunai in a browser";
  return [where, navigator.userAgent, ...diary.steps].join("\n");
}

/** The video never played. Release it without writing a progress event. @param {string} session */
export function releaseSession(session) {
  void ask("/api/release", { session }).catch(() => {});
}
