/**
 * The phone page. Served as it is written, so it stays plain JavaScript; the
 * types come from `phone-types.ts` and `web/tsconfig.json` checks them.
 *
 * @import { PhoneCard, PhoneEpisode, PhoneEpisodeRef, PhoneError, PhoneHome, PhoneLane, PhoneSearch, PhoneTitle } from "../phone-types"
 * @typedef {{ view: "home" | "title", key?: string, query?: string }} Place
 */

import {
  clock,
  code,
  episodeButton,
  h,
  icon,
  message,
  meter,
  need,
  picture,
  Refused,
} from "./parts.js";
import { close, isOpen, start } from "./player.js";
import { episodeBones, homeBones, notice, problem, searchBones, titleBones } from "./states.js";
import { app, art, ask, cards, lastHome, listed, newHome, unpaired } from "./talk.js";

const TYPING_MS = 350;
const view = need("view", HTMLElement);

const KINDS = { anime: "Anime", series: "Series", film: "Film" };

/** Where Play goes when Kunai has not said: the start. @param {PhoneCard} card */
const firstOf = ({ kind, episode }) =>
  episode ?? (kind === "film" ? undefined : { season: 1, episode: 1 });

/** @param {PhoneCard} card */
const factsOf = (card) => [
  h("span", { class: card.kind }, KINDS[card.kind]),
  card.year && card.year !== "?" ? ` ${card.year}` : null,
];

/**
 * @param {PhoneCard} card
 * @param {boolean} [resume]
 */
function cardButton(card, resume = false) {
  cards.set(card.key, card);
  return h(
    "button",
    {
      class: "card",
      type: "button",
      click: () =>
        resume ? void start(card.key, card.episode) : go({ view: "title", key: card.key }),
    },
    h("span", { class: "poster" }, card.title, picture(card.poster), meter(card.progress)),
    h("strong", {}, card.title),
    h("small", {}, ...(card.detail ? [card.detail] : factsOf(card))),
  );
}

/** The first thing on the home page: what you were watching, or the most popular title. @param {PhoneCard} card */
function leadCard(card) {
  cards.set(card.key, card);
  const resuming = card.detail !== undefined;
  const open = () => go({ view: "title", key: card.key });
  return h(
    "section",
    { class: "lead", "aria-label": card.title },
    h(
      "button",
      { class: "lead-picture", type: "button", "aria-label": `About ${card.title}`, click: open },
      picture(card.poster?.replace("/w342/", "/w780/"), true),
    ),
    h(
      "div",
      { class: "lead-words" },
      h("h1", {}, card.title),
      h("p", { class: "small dim" }, ...(card.detail ? [card.detail] : factsOf(card))),
      card.progress ? h("div", { class: "lead-meter" }, meter(card.progress)) : null,
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          { class: "go", type: "button", click: () => void start(card.key, firstOf(card)) },
          icon("play"),
          resuming ? "Continue" : "Play",
        ),
        h("button", { class: "quiet", type: "button", click: open }, "Details"),
      ),
    ),
  );
}

/* Where the page is. The address keeps it, so Back and a reload both work. */

/** @type {AbortController} */
let loading = new AbortController();
/** @type {PhoneLane} */
let lane = localStorage.getItem("kunai-lane") === "anime" ? "anime" : "screen";
/** @type {Map<string, number>} */
const scrolled = new Map();

/** @returns {Place} */
function here() {
  const query = new URLSearchParams(location.search);
  const key = query.get("title");
  return key ? { view: "title", key } : { view: "home", query: query.get("q") ?? "" };
}

/** @param {Place} place */
function go(place) {
  scrolled.set(location.search, scrollY);
  const query = new URLSearchParams();
  if (place.key) query.set("title", place.key);
  if (place.query) query.set("q", place.query);
  history.pushState(null, "", query.size > 0 ? `/?${query}` : "/");
  void show();
}

async function show() {
  loading.abort();
  loading = new AbortController();
  const { signal } = loading;
  const place = here();
  if (place.view === "title" && place.key) await showTitle(place.key, signal);
  else await showHome(place.query ?? "", signal);
  if (!signal.aborted) app?.ready();
}

/** Puts a page back where it was left, once enough of it is there. */
const settle = () => scrollTo(0, scrolled.get(location.search) ?? 0);

/* Home and search */

const input = h("input", {
  type: "search",
  name: "q",
  placeholder: "Search",
  "aria-label": "Search",
  enterkeyhint: "search",
  autocomplete: "off",
  autocapitalize: "off",
  spellcheck: "false",
});
const lanes = h("div", { class: "lanes", role: "group", "aria-label": "Search in" });
const body = h("div");
/** @type {ReturnType<typeof setTimeout> | undefined} */
let typing;

/** Goes to what is in the search box. While typing, one step back leaves the whole search. */
function search() {
  clearTimeout(typing);
  const query = input.value.trim();
  const before = here().query ?? "";
  if (query === before) return;
  if (!before || !query) return go({ view: "home", query });
  history.replaceState(null, "", `/?${new URLSearchParams({ q: query })}`);
  void show();
}

input.addEventListener("input", () => {
  clearTimeout(typing);
  const { length } = input.value.trim();
  if (length !== 1) typing = setTimeout(search, length === 0 ? 0 : TYPING_MS);
});
const bar = h(
  "header",
  { class: "bar" },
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
  lanes,
);

/** @param {PhoneLane} to */
function chooseLane(to) {
  lane = to;
  localStorage.setItem("kunai-lane", to);
  void show();
}

function drawLanes() {
  /** @param {PhoneLane} name @param {string} label */
  const choice = (name, label) =>
    h(
      "button",
      { type: "button", "aria-pressed": String(lane === name), click: () => chooseLane(name) },
      label,
    );
  lanes.replaceChildren(choice("screen", "Films and series"), choice("anime", "Anime"));
}

/**
 * @param {string} query
 * @param {AbortSignal} signal
 */
async function showHome(query, signal) {
  document.title = query ? `${query} | Kunai` : "Kunai";
  if (document.activeElement !== input) input.value = query;
  // Moving the box would close the keyboard someone is typing on.
  if (bar.parentElement !== view) view.replaceChildren(bar, body);
  lanes.hidden = !query;
  if (query) await showFound(query, signal);
  else await showRows(signal);
}

/**
 * @param {string} query
 * @param {AbortSignal} signal
 */
async function showFound(query, signal) {
  drawLanes();
  // What was found for the letters so far stays, a little paler, until the next arrives.
  if (body.querySelector(".found")) body.classList.add("old");
  else body.replaceChildren(searchBones());
  /** @type {PhoneSearch} */
  let found;
  try {
    found = await ask(`/api/search?${new URLSearchParams({ q: query, lane })}`, undefined, signal);
  } catch (error) {
    if (!signal.aborted) refused(error, body);
    return;
  }
  if (signal.aborted) return;
  body.classList.remove("old");
  if (found.cards.length > 0) {
    body.replaceChildren(
      h("div", { class: "grid found" }, ...found.cards.map((card) => cardButton(card))),
    );
    return settle();
  }
  const other = lane === "anime" ? "Films and series" : "Anime";
  body.replaceChildren(
    found.failed
      ? problem("Search is not answering right now.", () => void show())
      : problem(
          `Nothing found for ${query}. Check the spelling, or look in the other list.`,
          () => chooseLane(lane === "anime" ? "screen" : "anime"),
          `Search in ${other}`,
        ),
  );
}

/** Says why something is missing, unless the page has already gone to the pairing code. @param {unknown} error @param {HTMLElement} place */
function refused(error, place) {
  if (error instanceof Refused && error.answer.pair) return;
  place.classList.remove("old");
  place.replaceChildren(problem(message(error), () => void show()));
}

/** @type {{ home: PhoneHome | null, rows: Node[] }} */
let drawn = { home: null, rows: [] };

/** @param {PhoneHome} home */
function drawRows(home) {
  // Drawn once and kept, so each row stays where a finger left it.
  if (!drawn.home || JSON.stringify(drawn.home) !== JSON.stringify(home)) {
    const [lead] = home.rows[0]?.cards ?? [];
    drawn = {
      home,
      rows: [
        ...(lead ? [leadCard(lead)] : []),
        ...home.rows
          .map(({ label, cards: all }) => ({ label, some: all.filter((card) => card !== lead) }))
          .filter(({ some }) => some.length > 0)
          .map(({ label, some }) =>
            h(
              "section",
              { class: "row" },
              h("h2", {}, label),
              h(
                "div",
                { class: "strip" },
                ...some.map((card) => cardButton(card, card.detail !== undefined)),
              ),
            ),
          ),
      ],
    };
  }
  if (body.firstChild !== drawn.rows[0] || body.childNodes.length !== drawn.rows.length)
    body.replaceChildren(...drawn.rows);
  body.classList.remove("old");
}

/** @param {AbortSignal} signal */
async function showRows(signal) {
  const last = lastHome();
  if (last && last.rows.length > 0) {
    drawRows(last);
    settle();
  } else body.replaceChildren(homeBones());
  try {
    const home = await newHome();
    if (signal.aborted) return;
    if (home.failed && last) {
      body.prepend(notice("The newest titles did not load.", () => void show()));
      return;
    }
    if (home.rows.length > 0) drawRows(home);
    if (home.failed)
      return body[home.rows.length > 0 ? "append" : "replaceChildren"](
        problem("The popular titles did not load. Check your connection.", () => void show()),
      );
    if (home.rows.length === 0)
      body.replaceChildren(
        problem("Search for a film, a series or an anime to start.", () => input.focus(), "Search"),
      );
    if (!last) settle();
  } catch (error) {
    if (signal.aborted) return;
    if (last) body.prepend(notice(message(error), () => void show()));
    else refused(error, body);
  }
}

/* One title */

/**
 * @param {string} key
 * @param {AbortSignal} signal
 */
async function showTitle(key, signal) {
  const back = h(
    "button",
    {
      class: "back",
      type: "button",
      "aria-label": "Back",
      click: () => (history.length > 1 ? history.back() : go({ view: "home" })),
    },
    icon("back"),
  );
  const top = h("div", { class: "backdrop" }, picture(art.get(key), true), back);
  const rest = h("div", {}, titleBones());
  // What the list already said is drawn at once.
  const card = cards.get(key);
  view.replaceChildren(
    top,
    ...(card
      ? [
          h(
            "div",
            { class: "title" },
            h("h1", {}, card.title),
            h("p", { class: "small dim" }, ...factsOf(card)),
          ),
        ]
      : []),
    rest,
  );
  scrollTo(0, 0);
  document.title = `${card?.title ?? "Title"} | Kunai`;
  try {
    // From the last home, a title can be opened before Kunai has listed it again.
    await listed();
    /** @type {PhoneTitle} */
    const title = await ask(`/api/title?${new URLSearchParams({ key })}`, undefined, signal);
    if (signal.aborted) return;
    drawTitle(key, title, top, signal);
  } catch (error) {
    if (!signal.aborted) refused(error, rest);
  }
}

/**
 * @param {string} key
 * @param {PhoneTitle} title
 * @param {HTMLElement} top
 * @param {AbortSignal} signal
 */
function drawTitle(key, title, top, signal) {
  const { card, next, seasons } = title;
  document.title = `${card.title} | Kunai`;
  cards.set(key, card);
  if (title.backdrop && !art.has(key)) {
    art.set(key, title.backdrop);
    top.prepend(picture(title.backdrop, true) ?? "");
  }
  const series = seasons.length > 0;
  const resuming = next.resumeSeconds > 0;
  const label = series
    ? `${resuming ? "Continue" : "Play"} ${code(next)}`
    : resuming
      ? `Continue from ${clock(next.resumeSeconds)}`
      : "Play";
  const overview = title.overview
    ? h(
        "p",
        { class: "clamp dim", click: () => overview?.classList.toggle("clamp") },
        title.overview,
      )
    : null;
  view.replaceChildren(
    top,
    h(
      "div",
      { class: "title" },
      h("h1", {}, card.title),
      h(
        "p",
        { class: "small dim" },
        h("span", { class: card.kind }, KINDS[card.kind]),
        ...[...title.facts, ...title.genres.slice(0, 3)].map((fact) => `, ${fact}`),
      ),
      title.note ? h("p", { class: "small" }, title.note) : null,
      h(
        "button",
        { class: "go", type: "button", click: () => void start(key, series ? next : undefined) },
        icon("play"),
        label,
      ),
      resuming &&
        h(
          "button",
          {
            class: "quiet",
            type: "button",
            click: () => void start(key, series ? next : undefined, 0),
          },
          "Play from the start",
        ),
      overview,
    ),
  );
  settle();
  if (series) void showEpisodes(key, title, signal);
}

/**
 * @param {string} key
 * @param {PhoneTitle} title
 * @param {AbortSignal} signal
 */
async function showEpisodes(key, { seasons, next }, signal) {
  const list = h("div");
  const picker = h("div", { class: "seasons", role: "group", "aria-label": "Season" });
  let newest = 0;
  /** @param {number} season */
  const load = async (season) => {
    newest += 1;
    const mine = newest;
    const stale = () => signal.aborted || mine !== newest;
    for (const button of picker.children)
      button.setAttribute(
        "aria-pressed",
        String(button.getAttribute("data-season") === String(season)),
      );
    list.replaceChildren(episodeBones());
    try {
      const parameters = new URLSearchParams({ key, season: String(season) });
      /** @type {{ episodes: PhoneEpisode[] }} */
      const { episodes } = await ask(`/api/episodes?${parameters}`, undefined, signal);
      if (stale()) return;
      list.replaceChildren(
        ...(episodes.length > 0
          ? episodes.map((episode) => episodeButton(episode, () => void start(key, episode)))
          : [h("div", { class: "note dim" }, "No episodes listed yet.")]),
      );
    } catch (error) {
      if (!stale()) list.replaceChildren(problem(message(error), () => void load(season)));
    }
  };
  if (seasons.length > 1)
    picker.append(
      ...seasons.map((season) =>
        h(
          "button",
          { type: "button", "data-season": String(season), click: () => void load(season) },
          season === 0 ? "Specials" : `Season ${season}`,
        ),
      ),
    );
  view.append(picker, list);
  await load(seasons.includes(next.season) ? next.season : (seasons[0] ?? 1));
}

addEventListener("popstate", async () => {
  // The page behind the player shows your place, so it waits for it to be kept.
  if (isOpen()) await Promise.race([close(), new Promise((done) => setTimeout(done, 1_000))]);
  void show();
});
addEventListener("online", () => {
  if (view.querySelector(".note, .notice")) void show();
});

/* Connecting */

/** @param {string} [words] */
function showPairing(words) {
  loading.abort();
  if (isOpen()) close();
  const digits = h("input", {
    name: "code",
    inputmode: "numeric",
    autocomplete: "one-time-code",
    maxlength: "7",
    required: true,
    "aria-describedby": "said",
  });
  const said = h("p", { id: "said", class: "bad", role: "alert" }, words ?? "");
  view.replaceChildren(
    h(
      "div",
      { class: "pair" },
      h("h1", {}, "Connect to Kunai"),
      h("p", { class: "dim" }, "The code is on the computer running Kunai."),
      h(
        "form",
        {
          submit: (event) => {
            event.preventDefault();
            void pair({ code: digits.value }, said);
          },
        },
        h("label", {}, "Code", digits),
        h("button", { class: "go", type: "submit" }, "Connect"),
      ),
      said,
    ),
  );
}

/**
 * @param {{ code?: string, secret?: string }} attempt
 * @param {HTMLElement} [said]
 */
async function pair(attempt, said) {
  const answer = await fetch("/api/pair", { method: "POST", body: JSON.stringify(attempt) }).catch(
    () => null,
  );
  if (answer?.ok) return show();
  /** @type {PhoneError} */
  const answered = (await answer?.json().catch(() => null)) ?? {
    error: "Kunai did not answer. Check that it is still running.",
  };
  if (said) said.textContent = answered.error;
  else showPairing(answered.error);
}

unpaired.show = () => showPairing();

const secret = location.hash.slice(1);
// Out of the address bar at once, so it is not shared or saved with a bookmark.
if (secret) history.replaceState(null, "", location.pathname + location.search);
void (secret ? pair({ secret }) : show());
