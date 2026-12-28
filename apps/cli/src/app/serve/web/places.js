/**
 * Where the page is. The address keeps it, so Back and a reload both work.
 *
 * @import { PhoneLane } from "../phone-types"
 * @typedef {"home" | "search" | "list" | "settings"} Tab
 * @typedef {{ view: Tab | "title", key?: string, query?: string, genre?: string, lane?: PhoneLane }} Place
 */

history.scrollRestoration = "manual";
/** @type {Map<string,{y:number,rows:number[]}>} */
const scrolled = new Map();

/** What draws a place. `app.js` fills it in. */
export const drawing = { show: () => {}, title: (/** @type {string} */ _key) => {} };
/** @type {Map<Tab,Place>} */
const tabs = new Map();
let current = here();
export function remember() {
  if (current.view === "title") return;
  tabs.set(current.view, current);
  scrolled.set(addressOf(current), {
    y: scrollY,
    rows: [...document.querySelectorAll("#view .strip")].map((row) => row.scrollLeft),
  });
  if (scrolled.size > 40) scrolled.delete(scrolled.keys().next().value ?? "");
}

/** A browser history jump can cross both modal entries and a tab change. */
export const atCurrentPage = (place = here()) => addressOf(current) === addressOf(place);

export function arrived(place = here()) {
  current = place;
}

/** @param {Tab} tab */
export function switchTab(tab) {
  if (current.view !== tab) return go(tabs.get(tab) ?? { view: tab });
  if (current.query || current.genre) return returnToSearch();
  scrollTo({
    top: 0,
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
  });
}

/** @returns {Place} */
export function here(search = location.search) {
  const query = new URLSearchParams(search);
  const key = query.get("title");
  if (key) return { view: "title", key };
  const lane = query.get("lane") === "anime" ? "anime" : "screen";
  const genre = query.get("genre");
  if (genre) return { view: "search", genre, lane };
  const page = query.get("page");
  if (page === "list" || page === "settings") return { view: page };
  const words = query.get("q") ?? "";
  return words || page === "search" ? { view: "search", query: words } : { view: "home" };
}

/** @param {Place} place */
export function addressOf({ view, key, query, genre, lane }) {
  const words = new URLSearchParams();
  if (key) words.set("title", key);
  else if (genre) {
    words.set("genre", genre);
    words.set("lane", lane ?? "screen");
  } else if (query) words.set("q", query);
  else if (view !== "home") words.set("page", view);
  return words.toString() ? `/?${words}` : "/";
}

/** @param {Place} place @param {boolean} [replace] */
export function go(place, replace = false) {
  if (place.view === "title" && place.key) return drawing.title(place.key);
  remember();
  if (replace) history.replaceState(history.state, "", addressOf(place));
  else
    history.pushState(
      { back: true, fromSearch: addressOf(current) === addressOf({ view: "search" }) },
      "",
      addressOf(place),
    );
  drawing.show();
}

/** A restored genre may have another tab behind it, or no history at all. */
export function returnToSearch() {
  if (history.state?.fromSearch) history.back();
  else go({ view: "search" }, true);
}

/** Restore the vertical position only after the content has real dimensions. */
export function settle() {
  const saved = scrolled.get(addressOf(current));
  scrollTo(0, saved?.y ?? 0);
  if (saved)
    document
      .querySelectorAll("#view .strip")
      .forEach((row, i) => (row.scrollLeft = saved.rows[i] ?? 0));
}
