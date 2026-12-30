/**
 * Where the page is. The address keeps it, so Back and a reload both work.
 *
 * @import { PhoneCard, PhoneLane } from "../phone-types"
 * @typedef {"home" | "search" | "calendar" | "list" | "settings"} Tab
 * @typedef {{ view: Tab | "title", key?: string, query?: string, filter?: string, lane?: PhoneLane }} Place
 */

history.scrollRestoration = "manual";
/** @type {Map<string,{y:number,rows:number[],byLabel:Map<string,number>}>} */
const scrolled = new Map();

/** What draws a place. `app.js` fills it in. */
export const drawing = {
  show: () => {},
  title: (/** @type {string} */ _key) => {},
  similar: (/** @type {readonly PhoneCard[]} */ _cards) => document.createElement("section"),
};
/** @type {Map<Tab,Place>} */
const tabs = new Map();
let current = here();
let keepScroll = false;

export function consumeKeepScroll() {
  const keeping = keepScroll;
  keepScroll = false;
  return keeping;
}

export function remember() {
  if (current.view === "title") return;
  const tabKey = current.view === "calendar" ? "list" : current.view;
  tabs.set(tabKey, current);
  const strips = [...document.querySelectorAll("#view .strip")];
  const byLabel = new Map();
  for (const strip of strips) {
    const label = strip.getAttribute("data-row-label");
    if (label && strip.scrollLeft > 0) byLabel.set(label, strip.scrollLeft);
  }
  scrolled.set(addressOf(current), {
    y: scrollY,
    rows: strips.map((row) => row.scrollLeft),
    byLabel,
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
  const activeTab = current.view === "calendar" ? "list" : current.view;
  if (activeTab !== tab) return go(tabs.get(tab) ?? { view: tab });
  if (current.view === "calendar") return go({ view: "list" }, true);
  if (current.query || current.filter) return returnToSearch(current.lane);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) scrollTo(0, 0);
  else scrollTo({ top: 0, behavior: "smooth" });
}

/** @returns {Place} */
export function here(search = location.search) {
  const query = new URLSearchParams(search);
  const key = query.get("title");
  if (key) return { view: "title", key };
  const rawLane = query.get("lane");
  const lane = rawLane === "anime" ? "anime" : rawLane === "screen" ? "screen" : undefined;
  const legacyGenre = query.get("genre");
  const filter = (query.get("f") ?? (legacyGenre ? `genre:${legacyGenre}` : "")).trim();
  const page = query.get("page");
  if (page === "calendar" || page === "list" || page === "settings") return { view: page };
  const words = (query.get("q") ?? "").trim();
  if (words || filter || page === "search") {
    /** @type {Place} */
    const place = { view: "search" };
    if (words) place.query = words;
    if (filter) place.filter = filter;
    if (lane) place.lane = lane;
    else if (filter) place.lane = "screen";
    return place;
  }
  return { view: "home" };
}

/** @param {Place} place */
export function addressOf({ view, key, query, filter, lane }) {
  const words = new URLSearchParams();
  if (key) words.set("title", key);
  else if (view === "search") {
    if (query) words.set("q", query);
    if (filter) words.set("f", filter);
    if (lane === "anime") words.set("lane", "anime");
    if (!query && !filter) words.set("page", "search");
  } else if (view !== "home") words.set("page", view);
  return words.toString() ? `/?${words}` : "/";
}

/** @param {Place} place @param {boolean} [replace] @param {boolean} [preserveScroll] */
export function go(place, replace = false, preserveScroll = false) {
  if (place.view === "title" && place.key) return drawing.title(place.key);
  remember();
  keepScroll = preserveScroll;
  const onCategories = current.view === "search" && !current.query && !current.filter;
  if (replace) history.replaceState(history.state, "", addressOf(place));
  else history.pushState({ back: true, fromSearch: onCategories }, "", addressOf(place));
  drawing.show();
}

/** A restored search or category may have another tab behind it, or no history at all. @param {PhoneLane} [lane] */
export function returnToSearch(lane) {
  if (history.state?.fromSearch) history.back();
  else go(lane === "anime" ? { view: "search", lane } : { view: "search" }, true);
}

/** Restore the vertical position only after the content has real dimensions. */
export function settle() {
  const saved = scrolled.get(addressOf(current));
  scrollTo(0, saved?.y ?? 0);
  if (saved)
    document.querySelectorAll("#view .strip").forEach((row, i) => {
      const label = row.getAttribute("data-row-label");
      const byLabel = label ? saved.byLabel.get(label) : undefined;
      row.scrollLeft = byLabel ?? saved.rows[i] ?? 0;
    });
}
