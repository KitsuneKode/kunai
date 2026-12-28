/**
 * The phone page: its tabs, the home screen and connecting. Served as it is
 * written, so it stays plain JavaScript; the types come from `phone-types.ts`
 * and `web/tsconfig.json` checks them.
 *
 * @import { PhoneError, PhoneHome } from "../phone-types"
 * @import { Tab } from "./places.js"
 */

import { leadCard, row } from "./cards.js";
import { h, icon, message, need } from "./parts.js";
import { addressOf, drawing, go, here, settle } from "./places.js";
import { close, isOpen } from "./player.js";
import { showGenre, showSearch } from "./search.js";
import { showSettings } from "./settings.js";
import { showShelf } from "./shelf.js";
import { homeBones, notice, problem } from "./states.js";
import { app, lastHome, newHome, unpaired } from "./talk.js";
import { showTitle } from "./title.js";

const view = need("view", HTMLElement);
const tabs = need("tabs", HTMLElement);

/** @type {readonly { tab: Tab, label: string }[]} */
const TABS = [
  { tab: "home", label: "Home" },
  { tab: "search", label: "Search" },
  { tab: "list", label: "My list" },
  { tab: "settings", label: "Settings" },
];
tabs.append(
  ...TABS.map(({ tab, label }) =>
    h(
      "a",
      {
        href: addressOf({ view: tab }),
        "data-tab": tab,
        click: (event) => {
          event.preventDefault();
          // A second tap on a tab goes back to the start of it, as everywhere on a phone.
          if (addressOf(here()) === addressOf({ view: tab }))
            scrollTo({ top: 0, behavior: "smooth" });
          else go({ view: tab });
        },
      },
      icon(tab),
      label,
    ),
  ),
);

/** @type {AbortController} */
let loading = new AbortController();
/** A title belongs to the tab it was opened from. @type {Tab} */
let tab = "home";

async function show() {
  loading.abort();
  loading = new AbortController();
  const { signal } = loading;
  const place = here();
  if (place.view !== "title") tab = place.view;
  tabs.hidden = false;
  for (const link of tabs.children) {
    if (link.getAttribute("data-tab") === tab) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (place.view === "title" && place.key) await showTitle(view, place.key, signal);
  else if (place.genre) await showGenre(view, place.genre, place.lane ?? "screen", signal);
  else if (place.view === "search") await showSearch(view, place.query ?? "", signal);
  else if (place.view === "list") await showShelf(view, signal);
  else if (place.view === "settings") await showSettings(view, signal);
  else await showHome(signal);
  if (!signal.aborted) app?.ready();
}
drawing.show = () => void show();

/* Home */

const body = h("div", { class: "home" });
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
          .map(({ label, cards }) => ({ label, some: cards.filter((card) => card !== lead) }))
          .filter(({ some }) => some.length > 0)
          .map(({ label, some }) => row(label, some)),
      ],
    };
  }
  if (body.firstChild !== drawn.rows[0] || body.childNodes.length !== drawn.rows.length)
    body.replaceChildren(...drawn.rows);
}

/** @param {AbortSignal} signal */
async function showHome(signal) {
  document.title = "Kunai";
  view.replaceChildren(body);
  const last = lastHome();
  if (last && last.rows.length > 0) {
    drawRows(last);
    settle();
  } else body.replaceChildren(homeBones());
  try {
    const home = await newHome();
    if (signal.aborted) return;
    if (home.failed && last) {
      body.prepend(notice("The newest titles did not load.", drawing.show));
      return;
    }
    if (home.rows.length > 0) drawRows(home);
    if (home.failed)
      return body[home.rows.length > 0 ? "append" : "replaceChildren"](
        problem("The popular titles did not load. Check your connection.", drawing.show),
      );
    if (home.rows.length === 0)
      body.replaceChildren(
        problem(
          "Search for a film, a series or an anime to start.",
          () => go({ view: "search" }),
          "Search",
        ),
      );
    if (!last) settle();
  } catch (error) {
    if (signal.aborted) return;
    if (last) body.prepend(notice(message(error), drawing.show));
    else body.replaceChildren(problem(message(error), drawing.show));
  }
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
  tabs.hidden = true;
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
