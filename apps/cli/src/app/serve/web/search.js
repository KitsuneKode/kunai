/**
 * The Search page: both lists at once while someone types, and genres before they do.
 *
 * @import { PhoneCard, PhoneLane, PhoneSearch } from "../phone-types"
 */

import { grid } from "./cards.js";
import { h, icon, message } from "./parts.js";
import { drawing, go, here, returnToSearch, settle } from "./places.js";
import { problem, searchBones } from "./states.js";
import { ask } from "./talk.js";

const TYPING_MS = 210;

/** Names as the catalogs know them, and as people read them. @type {Record<PhoneLane, [string, string][]>} */
const GENRES = {
  screen: [
    ["action", "Action"],
    ["comedy", "Comedy"],
    ["drama", "Drama"],
    ["science-fiction", "Science fiction"],
    ["horror", "Horror"],
    ["thriller", "Thriller"],
    ["crime", "Crime"],
    ["mystery", "Mystery"],
    ["romance", "Romance"],
    ["animation", "Animation"],
    ["family", "Family"],
    ["documentary", "Documentary"],
  ],
  anime: [
    ["action", "Action"],
    ["adventure", "Adventure"],
    ["comedy", "Comedy"],
    ["drama", "Drama"],
    ["fantasy", "Fantasy"],
    ["romance", "Romance"],
    ["slice-of-life", "Slice of life"],
    ["sports", "Sports"],
    ["supernatural", "Supernatural"],
    ["psychological", "Psychological"],
  ],
};
const LANES = { screen: "Films and series", anime: "Anime" };

const input = h("input", {
  type: "search",
  name: "q",
  placeholder: "Search titles",
  "aria-label": "Search",
  enterkeyhint: "search",
  autocomplete: "off",
  autocapitalize: "off",
  spellcheck: "false",
});
const body = h("div");
/** @type {ReturnType<typeof setTimeout> | undefined} */
let typing;

// Opening a result retains the search view. Cancel the uncommitted edit
// before a title gets its own history entry.
export function cancelTyping() {
  if (typing === undefined) return;
  clearTimeout(typing);
  typing = undefined;
  input.value = here().query ?? "";
}

/** Goes to what is in the search box. While typing, one step back leaves the whole search. */
function search() {
  clearTimeout(typing);
  typing = undefined;
  const query = input.value.trim();
  const before = here().query ?? "";
  if (query === before) return;
  if (!query) return returnToSearch();
  if (!before) return go({ view: "search", query });
  go({ view: "search", query }, true);
}

input.addEventListener("input", () => {
  clearTimeout(typing);
  const { length } = input.value.trim();
  typing = setTimeout(search, length === 0 ? 0 : TYPING_MS);
});
const bar = h(
  "header",
  { class: "bar" },
  h("h1", {}, "Search"),
  h(
    "form",
    {
      role: "search",
      submit: (event) => {
        event.preventDefault();
        input.blur();
        search();
      },
    },
    input,
  ),
);

/** @param {PhoneLane} lane */
const genres = (lane) =>
  h(
    "section",
    { class: "row" },
    h("h2", {}, LANES[lane]),
    h(
      "div",
      { class: "genres" },
      ...GENRES[lane].map(([genre, label]) =>
        h("button", { type: "button", click: () => go({ view: "search", genre, lane }) }, label),
      ),
    ),
  );

/**
 * @param {HTMLElement} view
 * @param {string} query
 * @param {AbortSignal} signal
 */
export async function showSearch(view, query, signal) {
  document.title = query ? `${query} | Kunai` : "Search | Kunai";
  // Letters still waiting to be searched must not pull someone back from another page.
  signal.addEventListener("abort", cancelTyping, { once: true });
  if (input.value.trim() !== query || document.activeElement !== input) input.value = query;
  // Moving the box would close the keyboard someone is typing on.
  if (bar.parentElement !== view) {
    view.replaceChildren(bar, body);
    if (!query) input.focus({ preventScroll: true });
  }
  if (!query) {
    body.classList.remove("old");
    body.replaceChildren(genres("screen"), genres("anime"));
    return settle();
  }
  // What was found for the letters so far stays, a little paler, until the next arrives.
  if (body.querySelector(".found")) body.classList.add("old");
  else body.replaceChildren(searchBones());

  /** @type {Record<PhoneLane, PhoneSearch | null>} */
  const found = { screen: null, anime: null };
  let failure = "";
  const draw = () => {
    const answered = [found.screen, found.anime];
    const waiting = answered.includes(null);
    // The film catalog lists anime too. The anime one knows them better.
    const anime = found.anime?.cards ?? [];
    const screen = (found.screen?.cards ?? []).filter(
      ({ kind }) => kind !== "anime" || anime.length === 0,
    );
    const sections = [
      { lane: /** @type {PhoneLane} */ ("screen"), some: screen },
      { lane: /** @type {PhoneLane} */ ("anime"), some: anime },
    ].filter(({ some }) => some.length > 0);
    if (sections.length === 0 && waiting) return;
    body.classList.remove("old");
    if (sections.length > 0)
      return body.replaceChildren(
        ...sections.map(({ lane, some }) =>
          h("section", { class: "row" }, h("h2", {}, LANES[lane]), grid(some)),
        ),
      );
    const broken = failure || answered.every((one) => one?.failed);
    body.replaceChildren(
      broken
        ? problem(failure || "Search is not answering right now.", drawing.show)
        : problem(
            `Nothing found for ${query}. Check the spelling, or try the original title.`,
            () => {
              input.select();
              input.focus();
            },
            "Change the search",
          ),
    );
  };
  await Promise.all(
    /** @type {PhoneLane[]} */ (["screen", "anime"]).map(async (lane) => {
      const words = new URLSearchParams({ q: query, lane });
      try {
        found[lane] = await ask(`/api/search?${words}`, undefined, signal);
      } catch (error) {
        if (signal.aborted) return;
        found[lane] = { cards: [], failed: true };
        failure = message(error);
      }
      if (!signal.aborted) draw();
    }),
  );
  if (!signal.aborted) settle();
}

/**
 * @param {HTMLElement} view
 * @param {string} genre
 * @param {PhoneLane} lane
 * @param {AbortSignal} signal
 */
export async function showGenre(view, genre, lane, signal) {
  const name = GENRES[lane].find(([known]) => known === genre)?.[1] ?? genre;
  const title = lane === "anime" ? `${name} anime` : name;
  document.title = `${title} | Kunai`;
  const list = h("div", {}, searchBones());
  view.replaceChildren(heading(title), list);
  scrollTo(0, 0);
  try {
    /** @type {{ cards: readonly PhoneCard[] }} */
    const { cards } = await ask(
      `/api/genre?${new URLSearchParams({ name: genre, lane })}`,
      undefined,
      signal,
    );
    if (signal.aborted) return;
    list.replaceChildren(
      cards.length > 0
        ? grid(cards)
        : problem("The catalog did not answer. Check your connection.", drawing.show),
    );
    settle();
  } catch (error) {
    if (!signal.aborted) list.replaceChildren(problem(message(error), drawing.show));
  }
}

/** @param {string} title */
const heading = (title) =>
  h(
    "header",
    { class: "heading" },
    h(
      "button",
      {
        class: "step",
        type: "button",
        "aria-label": "Back",
        click: returnToSearch,
      },
      icon("back"),
    ),
    h("h1", {}, title),
  );
