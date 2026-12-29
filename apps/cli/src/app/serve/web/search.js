/**
 * The Search page: typed search, the Filters sheet, Categories and Saved filters.
 * Every genre, category, filter group and label comes from the server.
 *
 * @import { PhoneCard, PhoneCategories, PhoneCategory, PhoneFilterChip, PhoneLane, PhoneSearch } from "../phone-types"
 * @import { Place } from "./places.js"
 */

import { cardButton, grid, recentSearchesSection, rememberSearch } from "./cards.js";
import { openFilters, openRemoveFilter, openRenameFilter, openSaveFilter } from "./filters.js";
import { h, icon, message } from "./parts.js";
import { consumeKeepScroll, drawing, go, here, returnToSearch, settle } from "./places.js";
import { problem, searchBones, showSlowWords } from "./states.js";
import { ask } from "./talk.js";

const TYPING_MS = 210;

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

const filterCount = h("span", { class: "filter-badge", hidden: true });
const filterButton = h(
  "button",
  {
    class: "quiet filter-trigger",
    type: "button",
    "aria-label": "Filters",
    click: () => {
      cancelTyping();
      const place = here();
      const lane = place.lane ?? activeLane;
      const hadResults = Boolean(place.query || place.filter);
      openFilters({
        lane,
        filter: place.filter ?? "",
        onApply: ({ lane: nextLane, filter: nextFilter }) => {
          const typed = input.value.trim();
          /** @type {Place} */
          const nextPlace = { view: "search" };
          if (typed) nextPlace.query = typed;
          if (nextFilter) {
            nextPlace.filter = nextFilter;
            nextPlace.lane = nextLane;
          } else if (nextLane === "anime") {
            nextPlace.lane = nextLane;
          }
          const same =
            (place.query ?? "") === (nextPlace.query ?? "") &&
            (place.filter ?? "") === (nextPlace.filter ?? "") &&
            (place.lane ?? "screen") === (nextPlace.lane ?? "screen");
          if (!same) go(nextPlace, false, hadResults);
        },
        onSaved: () => {
          const now = here();
          if (now.view === "search" && !now.query && !now.filter) drawing.show();
        },
      });
    },
  },
  icon("filter"),
  h("span", { class: "filter-trigger-label" }, "Filters"),
  filterCount,
);

const chipsHost = h("div", { class: "chips-bar", hidden: true });
const noteHost = h("p", { class: "filter-note small", role: "status", hidden: true });
const body = h("div");

/** Remember the lane last picked on Search so opening Filters stays in it. @type {PhoneLane} */
let activeLane = "screen";
/** True while a newly submitted search is in flight and prior results must not open. */
let pendingSearch = false;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let typing;
/** @type {IntersectionObserver | undefined} */
let scrollObserver;

// Opening a result retains the search view. Cancel the uncommitted edit
// before a title gets its own history entry.
export function cancelTyping() {
  if (typing === undefined) return;
  clearTimeout(typing);
  typing = undefined;
  input.value = here().query ?? "";
}

/** Goes to what is in the search box while keeping any active filters. */
function search() {
  clearTimeout(typing);
  typing = undefined;
  const query = input.value.trim();
  const place = here();
  const before = place.query ?? "";
  if (query === before) return;
  if (!query && !place.filter) return returnToSearch(place.lane);
  /** @type {Place} */
  const next = { view: "search" };
  if (query) next.query = query;
  if (place.filter) next.filter = place.filter;
  if (place.lane) next.lane = place.lane;
  if (!before && !place.filter) return go(next);
  go(next, true, Boolean(body.querySelector(".found")));
}

input.addEventListener("input", () => {
  clearTimeout(typing);
  const { length } = input.value.trim();
  typing = setTimeout(search, length === 0 ? 0 : TYPING_MS);
});

/** @param {Place} place */
function selectedScope(place) {
  if (place.lane === "anime") return "anime";
  return /(?:^|\s)type:(movie|series)(?=\s|$)/.exec(place.filter ?? "")?.[1] ?? "all";
}

// Use the same filters as the Filters sheet, pagination and saved searches.
const catalogs = h(
  "div",
  { class: "lane-switch search-scopes", role: "group", "aria-label": "Search in" },
  ...Object.entries({ all: "All", series: "Series", movie: "Movies", anime: "Anime" }).map(
    ([scope, name]) =>
      h(
        "button",
        {
          type: "button",
          class: "lane-option",
          "data-scope": scope,
          click: () => {
            const place = here();
            if (scope === selectedScope(place)) return;
            const query = input.value.trim();
            clearTimeout(typing);
            typing = undefined;
            const other = (place.filter ?? "")
              .split(/\s+/)
              .filter((x) => x && !x.startsWith("type:"));
            const currentLane = place.lane ?? "screen";
            const lane = scope === "anime" ? "anime" : "screen";
            const type = scope === "series" || scope === "movie" ? "type:" + scope : "";
            const filter = [type, ...(lane === currentLane ? other : [])].filter(Boolean).join(" ");
            go({ view: "search", query, lane, filter }, true);
          },
        },
        name,
      ),
  ),
);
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
        rememberSearch(input.value);
        input.blur();
        search();
      },
    },
    input,
    filterButton,
  ),
  catalogs,
  chipsHost,
  noteHost,
);

body.addEventListener(
  "click",
  (event) => {
    if (
      pendingSearch &&
      event.target instanceof Element &&
      event.target.closest(".found .card, .load-more")
    ) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.target instanceof Element && event.target.closest(".found .card")) {
      const q = here().query ?? input.value;
      if (q) rememberSearch(q);
    }
  },
  true,
);

function stopMoreObserver() {
  scrollObserver?.disconnect();
  scrollObserver = undefined;
}

/**
 * @param {readonly PhoneFilterChip[]} chips
 * @param {{ query: string, lane: PhoneLane, f: string, canSave: boolean, defaultName: string }} ctx
 */
function renderChips(chips, ctx) {
  if (chips.length === 0) {
    chipsHost.hidden = true;
    chipsHost.replaceChildren();
    filterCount.hidden = true;
    filterCount.textContent = "";
    filterButton.setAttribute("aria-label", "Filters");
    filterButton.classList.remove("has-filters");
    return;
  }
  filterCount.hidden = false;
  filterCount.textContent = String(chips.length);
  filterButton.setAttribute("aria-label", `Filters, ${chips.length} active`);
  filterButton.classList.add("has-filters");
  chipsHost.hidden = false;
  chipsHost.replaceChildren(
    h(
      "div",
      { class: "chips-list" },
      ...chips.map((chip) =>
        h(
          "button",
          {
            type: "button",
            class: [
              "chip",
              chip.excluded ? "excluded" : "",
              chip.caveat === "ignored" ? "ignored" : chip.caveat ? "caveat" : "",
            ]
              .filter(Boolean)
              .join(" "),
            "aria-label": chip.caveat
              ? `Remove ${chip.label} (${chip.caveat})`
              : `Remove ${chip.label}`,
            click: () => {
              const nextFilter = chip.without;
              /** @type {Place} */
              const nextPlace = { view: "search" };
              if (ctx.query) nextPlace.query = ctx.query;
              if (nextFilter) {
                nextPlace.filter = nextFilter;
                nextPlace.lane = ctx.lane;
              } else if (ctx.lane === "anime") {
                nextPlace.lane = ctx.lane;
              }
              go(nextPlace, false, true);
            },
          },
          h("span", { class: "chip-text" }, chip.label),
          chip.caveat === "partly ignored"
            ? h("span", { class: "chip-caveat small" }, "partly")
            : null,
          icon("failed"),
        ),
      ),
    ),
    h(
      "div",
      { class: "chips-actions" },
      h(
        "button",
        {
          type: "button",
          class: "chip-action",
          click: () => {
            if (ctx.query) {
              go({ view: "search", query: ctx.query }, false, true);
            } else {
              go(
                ctx.lane === "anime" ? { view: "search", lane: ctx.lane } : { view: "search" },
                false,
                false,
              );
            }
          },
        },
        "Clear",
      ),
      ctx.canSave
        ? h(
            "button",
            {
              type: "button",
              class: "chip-action",
              click: () =>
                openSaveFilter({
                  lane: ctx.lane,
                  f: ctx.f,
                  defaultName: ctx.defaultName,
                  onSaved: () => {
                    noteHost.hidden = false;
                    noteHost.textContent = "Saved to Yours.";
                  },
                }),
            },
            "Save",
          )
        : null,
    ),
  );
}

/** @param {string | undefined} text */
function renderNote(text) {
  if (!text) {
    noteHost.hidden = true;
    noteHost.textContent = "";
    return;
  }
  noteHost.hidden = false;
  noteHost.textContent = text;
}

/** @param {PhoneCategory} item */
function savedCard(item) {
  return h(
    "div",
    { class: "saved-item" },
    h(
      "button",
      {
        type: "button",
        class: "category-card saved-open",
        click: () => go({ view: "search", filter: item.f, lane: item.lane }),
      },
      h("strong", {}, item.name),
      item.detail ? h("small", { class: "dim" }, item.detail) : null,
    ),
    h(
      "div",
      { class: "saved-actions" },
      h(
        "button",
        {
          type: "button",
          class: "step saved-act",
          "aria-label": `Rename ${item.name}`,
          click: () => openRenameFilter({ item, onRenamed: () => drawing.show() }),
        },
        icon("edit"),
      ),
      h(
        "button",
        {
          type: "button",
          class: "step saved-act",
          "aria-label": `Remove ${item.name}`,
          click: () => openRemoveFilter({ item, onRemoved: () => drawing.show() }),
        },
        icon("failed"),
      ),
    ),
  );
}

/** @param {PhoneLane} lane @param {AbortSignal} signal */
async function showCategories(lane, signal) {
  renderChips([], { query: "", lane, f: "", canSave: false, defaultName: "" });
  renderNote(undefined);
  if (!body.querySelector(".categories-view"))
    body.replaceChildren(h("div", { class: "categories-loading" }, searchBones()));
  else body.classList.add("old");
  try {
    /** @type {PhoneCategories} */
    const data = await ask(`/api/categories?${new URLSearchParams({ lane })}`, undefined, signal);
    if (signal.aborted) return;
    body.classList.remove("old");
    const allItems = data.sections.flatMap((section) => section.items);
    const sections = data.sections.map((section) => {
      if (section.id === "yours")
        return h(
          "section",
          { class: "row" },
          h("h2", {}, section.label),
          h("div", { class: "saved-list" }, ...section.items.map(savedCard)),
        );
      if (section.id === "start") {
        const surprise =
          allItems.length > 0
            ? h(
                "button",
                {
                  type: "button",
                  class: "category-card surprise-card",
                  click: () => {
                    const pick = allItems[Math.floor(Math.random() * allItems.length)];
                    if (pick) go({ view: "search", filter: pick.f, lane: pick.lane });
                  },
                },
                h("strong", {}, "Surprise me"),
                h("small", { class: "dim" }, "Pick a category at random"),
              )
            : null;
        return h(
          "section",
          { class: "row" },
          h("h2", {}, section.label),
          h(
            "div",
            { class: "category-cards" },
            ...section.items.map((item) =>
              h(
                "button",
                {
                  type: "button",
                  class: "category-card",
                  click: () => go({ view: "search", filter: item.f, lane: item.lane }),
                },
                h("strong", {}, item.name),
                item.detail ? h("small", { class: "dim" }, item.detail) : null,
              ),
            ),
            surprise,
          ),
        );
      }
      return h(
        "section",
        { class: "row" },
        h("h2", {}, section.label),
        h(
          "div",
          { class: "genres" },
          ...section.items.map((item) =>
            h(
              "button",
              {
                type: "button",
                click: () => go({ view: "search", filter: item.f, lane: item.lane }),
              },
              item.name,
            ),
          ),
        ),
      );
    });
    const recentsHost = h("div");
    const paintRecents = () => {
      const node = recentSearchesSection((term) => {
        rememberSearch(term);
        input.value = term;
        go({ view: "search", query: term });
      }, paintRecents);
      recentsHost.replaceChildren(...(node ? [node] : []));
    };
    paintRecents();
    body.replaceChildren(h("div", { class: "categories-view" }, recentsHost, ...sections));
    settle();
  } catch (error) {
    if (signal.aborted) return;
    body.classList.remove("old");
    body.replaceChildren(problem(message(error), drawing.show));
  }
}

/**
 * Wires infinite scroll + manual button for appending later pages to one grid.
 *
 * @param {HTMLElement} gridEl
 * @param {Set<string>} seen
 * @param {{ query: string, filter: string, lane: PhoneLane | "all", nextPage: number | undefined, mixed?: boolean }} state
 * @param {AbortSignal} signal
 */
function attachMore(gridEl, seen, state, signal) {
  if (!state.nextPage) return null;
  /** @type {number | undefined} */
  let nextPage = state.nextPage;
  let busy = false;

  const button = h(
    "button",
    { class: "quiet load-more", type: "button", click: () => void loadNext() },
    "Load more",
  );
  const status = h("p", { class: "small dim more-status", role: "status" });
  const sentinel = h("div", { class: "more-sentinel" }, button, status);

  async function loadNext() {
    if (busy || !nextPage || signal.aborted) return;
    busy = true;
    button.disabled = true;
    button.hidden = true;
    status.textContent = "Loading more…";
    const params = new URLSearchParams({ lane: state.lane, page: String(nextPage) });
    if (state.mixed) params.set("catalog", "multi");
    if (state.query) params.set("q", state.query);
    if (state.filter) params.set("f", state.filter);
    try {
      /** @type {PhoneSearch} */
      const more = await ask(`/api/search?${params}`, undefined, signal);
      if (signal.aborted) return;
      const fresh = more.cards.filter((card) => {
        if (seen.has(card.key)) return false;
        seen.add(card.key);
        return true;
      });
      if (fresh.length > 0) {
        gridEl.append(...fresh.map((card) => cardButton(card)));
      }
      nextPage = more.nextPage;
      busy = false;
      if (!nextPage) {
        sentinel.remove();
        stopMoreObserver();
        return;
      }
      status.textContent = "";
      button.disabled = false;
      button.hidden = false;
      button.textContent = "Load more";
      // If the page returned only duplicates (e.g., overlapping catalog pages), fetch next if visible.
      if (fresh.length === 0 && sentinel.getBoundingClientRect().top < innerHeight + 320) {
        void loadNext();
      }
    } catch (error) {
      if (signal.aborted) return;
      busy = false;
      status.textContent = message(error);
      button.disabled = false;
      button.hidden = false;
      button.textContent = "Try again";
    }
  }

  if ("IntersectionObserver" in window) {
    scrollObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadNext();
      },
      { rootMargin: "320px" },
    );
    scrollObserver.observe(sentinel);
  }

  return sentinel;
}

/**
 * @param {HTMLElement} view
 * @param {Place} place
 * @param {AbortSignal} signal
 */
export async function showSearch(view, place, signal) {
  stopMoreObserver();
  const query = place.query ?? "";
  const filter = place.filter ?? "";
  const lane = place.lane ?? "screen";
  activeLane = lane;
  const scope = selectedScope(place);
  for (const button of catalogs.querySelectorAll("button"))
    button.setAttribute("aria-pressed", String(button.dataset.scope === scope));
  if (body.dataset.scope !== scope) {
    body.dataset.scope = scope;
    body.replaceChildren();
    body.classList.remove("old");
  }
  const preserveScroll = consumeKeepScroll();
  const savedY = preserveScroll ? scrollY : 0;

  document.title = query
    ? `${query} | Kunai`
    : filter
      ? "Filtered search | Kunai"
      : "Search | Kunai";
  signal.addEventListener(
    "abort",
    () => {
      cancelTyping();
      stopMoreObserver();
    },
    { once: true },
  );

  if (input.value.trim() !== query || document.activeElement !== input) input.value = query;
  // Moving the box would close the keyboard someone is typing on.
  if (bar.parentElement !== view) {
    view.replaceChildren(bar, body);
    if (!query && !filter) input.focus({ preventScroll: true });
  }

  if (!query && !filter) {
    await showCategories(lane, signal);
    return;
  }

  // Mark prior results stale at once so a tap cannot open a title from the last search.
  const previous = body.querySelectorAll(".found");
  const hadFound = previous.length > 0;
  for (const results of previous) results.setAttribute("inert", "");
  pendingSearch = true;
  body.setAttribute("aria-busy", "true");
  if (hadFound) body.classList.add("old");
  const waitHint = hadFound
    ? undefined
    : setTimeout(() => {
        if (!signal.aborted) {
          body.replaceChildren(searchBones());
          showSlowWords(body, "Searching…", signal, 2_800);
        }
      }, 120);
  const stopWait = () => {
    clearTimeout(waitHint);
    pendingSearch = false;
    body.classList.remove("old");
    body.removeAttribute("aria-busy");
  };
  signal.addEventListener("abort", stopWait, { once: true });

  const finishScroll = () => {
    if (preserveScroll) scrollTo(0, savedY);
    else settle();
  };

  if (filter) {
    const params = new URLSearchParams({ lane, f: filter, page: "1" });
    if (query) params.set("q", query);
    try {
      /** @type {PhoneSearch} */
      const found = await ask(`/api/search?${params}`, undefined, signal);
      if (signal.aborted) return;
      stopWait();
      const chips = found.chips ?? [];
      renderChips(chips, {
        query,
        lane,
        f: found.f ?? filter,
        canSave: Boolean(found.canSave),
        defaultName: found.defaultName ?? "",
      });
      renderNote(found.note);
      if (chips.length > 0 && !query) {
        document.title = `${chips.map((c) => c.label).join(", ")} | Kunai`;
      }
      if (found.cards.length > 0) {
        const seen = new Set(found.cards.map((card) => card.key));
        const cardsGrid = grid(found.cards);
        const sentinel = attachMore(
          cardsGrid,
          seen,
          { query, filter: found.f ?? filter, lane, nextPage: found.nextPage, mixed: found.mixed },
          signal,
        );
        body.replaceChildren(
          h(
            "section",
            { class: "row" },
            found.laneLabel ? h("h2", {}, found.laneLabel) : null,
            cardsGrid,
            sentinel,
          ),
        );
      } else if (found.failed) {
        body.replaceChildren(problem("Search is not answering right now.", drawing.show));
      } else {
        body.replaceChildren(
          h(
            "div",
            { class: "note", role: "alert" },
            h(
              "p",
              {},
              query
                ? `Nothing found for "${query}" with these filters.`
                : "Nothing matched those filters.",
            ),
            h(
              "div",
              { class: "actions" },
              h(
                "button",
                { class: "quiet", type: "button", click: () => filterButton.click() },
                "Change filters",
              ),
              h(
                "button",
                {
                  class: "quiet",
                  type: "button",
                  click: () =>
                    go(
                      query
                        ? { view: "search", query }
                        : lane === "anime"
                          ? { view: "search", lane }
                          : { view: "search" },
                      false,
                      true,
                    ),
                },
                "Clear filters",
              ),
            ),
          ),
        );
      }
      finishScroll();
    } catch (error) {
      if (signal.aborted) return;
      stopWait();
      body.replaceChildren(problem(message(error), drawing.show));
    }
    return;
  }

  // All ranks films, series and anime into one list. Anime stays in its own catalog.
  const asked = lane === "anime" ? "anime" : "all";
  renderChips([], { query, lane, f: "", canSave: false, defaultName: "" });
  renderNote(undefined);

  try {
    const words = new URLSearchParams({ q: query, lane: asked, page: "1" });
    /** @type {PhoneSearch} */
    const found = await ask(`/api/search?${words}`, undefined, signal);
    if (signal.aborted) return;
    stopWait();
    renderNote(found.note);
    if (found.cards.length > 0) {
      const seen = new Set(found.cards.map((card) => card.key));
      const cardsGrid = grid(found.cards);
      const sentinel = found.nextPage
        ? attachMore(
            cardsGrid,
            seen,
            { query, filter: "", lane: asked, nextPage: found.nextPage },
            signal,
          )
        : null;
      body.replaceChildren(h("section", { class: "row search-results" }, cardsGrid, sentinel));
    } else if (found.failed) {
      body.replaceChildren(problem("Search is not answering right now.", drawing.show));
    } else {
      body.replaceChildren(
        h(
          "div",
          { class: "note search-empty", role: "status" },
          h("h2", {}, `No results for "${query}"`),
          h(
            "p",
            { class: "dim" },
            "Check the spelling, try fewer words, or search by the original title.",
          ),
          h(
            "div",
            { class: "actions" },
            h(
              "button",
              {
                class: "go",
                type: "button",
                click: () => {
                  input.focus();
                  input.select();
                },
              },
              "Edit search",
            ),
            h(
              "button",
              {
                class: "quiet",
                type: "button",
                click: () => {
                  input.value = "";
                  returnToSearch(place.lane);
                },
              },
              "Browse categories",
            ),
          ),
        ),
      );
    }
    finishScroll();
  } catch (error) {
    if (signal.aborted) return;
    stopWait();
    body.replaceChildren(problem(message(error), drawing.show));
  }
}
