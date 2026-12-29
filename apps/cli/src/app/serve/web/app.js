/**
 * The phone page: its tabs, the home screen and connecting. Served as it is
 * written, so it stays plain JavaScript; the types come from `phone-types.ts`
 * and `web/tsconfig.json` checks them.
 *
 * @import { PhoneError, PhoneHome } from "../phone-types"
 * @import { Tab } from "./places.js"
 */

import { showCalendar } from "./calendar.js";
import { leadCard, row } from "./cards.js";
import { maybeOpenOfflineDownloads } from "./downloads.js";
import { installKeys } from "./keys.js";
import { covered, dismiss, sheet, reconcile, resetLayers } from "./layers.js";
import { sources } from "./media.js";
import { h, icon, message, need } from "./parts.js";
import {
  addressOf,
  arrived,
  atCurrentPage,
  drawing,
  go,
  here,
  remember,
  settle,
  switchTab,
} from "./places.js";
import { cancelTyping, showSearch } from "./search.js";
import { showSettings } from "./settings.js";
import { showShelf } from "./shelf.js";
import { homeBones, notice, problem } from "./states.js";
import { ask, app, lastHome, newHome, unpaired } from "./talk.js";
import { showTitle } from "./title.js";
import { updatedNotice } from "./updates.js";

const view = need("view", HTMLElement);
const tabs = need("tabs", HTMLElement);
installKeys({ covered, dismiss });

/** @type {readonly { tab: Tab, label: string }[]} */
const TABS = [
  { tab: "home", label: "Home" },
  { tab: "search", label: "Search" },
  { tab: "calendar", label: "Calendar" },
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
          switchTab(tab);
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

async function show(place = here()) {
  loading.abort();
  loading = new AbortController();
  const { signal } = loading;
  arrived(place);
  if (place.view === "title" && place.key) {
    history.replaceState(null, "", "/");
    void show();
    return drawing.title(place.key);
  }
  if (place.view !== "title") tab = place.view;
  document.body.classList.remove("pairing");
  tabs.hidden = false;
  for (const link of tabs.children) {
    if (link.getAttribute("data-tab") === tab) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (place.view === "search") await showSearch(view, place, signal);
  else if (place.view === "calendar") await showCalendar(view, signal);
  else if (place.view === "list") await showShelf(view, signal);
  else if (place.view === "settings") await showSettings(view, signal);
  else {
    await showHome(signal);
    if (!signal.aborted && !covered()) void maybeOpenOfflineDownloads();
  }
  if (!signal.aborted && !covered()) app?.ready();
}
drawing.show = () => void show();

/** @param {string} key @param {number} [restoreId] */
function openTitle(key, restoreId) {
  cancelTyping();
  const controller = new AbortController();
  const content = h("div");
  const previous = document.title;
  const root = sheet(
    "Title",
    content,
    () => {
      controller.abort();
      document.title = previous;
    },
    addressOf({ view: "title", key }),
    restoreId,
  );
  root.classList.add("details");
  void showTitle(content, key, controller.signal);
}
drawing.title = openTitle;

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
  const surpriseNote = h("p", { class: "bad small", role: "alert", hidden: true });
  const surpriseBtn = h(
    "button",
    {
      class: "quiet brand-btn",
      type: "button",
      "aria-label": "Surprise me",
      title: "Surprise me",
      click: async () => {
        surpriseNote.hidden = true;
        surpriseBtn.disabled = true;
        try {
          /** @type {{ card: import("../phone-types").PhoneCard }} */
          const found = await ask("/api/surprise", undefined, signal);
          if (!signal.aborted && found?.card) go({ view: "title", key: found.card.key });
        } catch (error) {
          if (!signal.aborted) {
            surpriseNote.textContent = message(error);
            surpriseNote.hidden = false;
          }
        } finally {
          surpriseBtn.disabled = false;
        }
      },
    },
    icon("shuffle"),
    h("span", { class: "brand-label" }, "Surprise me"),
  );
  const brand = h(
    "header",
    { class: "brand" },
    h("strong", {}, h("span", { class: "kanna", "aria-hidden": "true" }), "Kunai"),
    h(
      "div",
      { class: "brand-tools" },
      surpriseBtn,
      h(
        "button",
        {
          class: "quiet brand-btn",
          type: "button",
          "aria-label": "Sources",
          title: "Sources",
          click: sources,
        },
        icon("server"),
        h("span", { class: "brand-label" }, "Sources"),
      ),
    ),
  );
  const updated = updatedNotice();
  view.replaceChildren(brand, surpriseNote, ...(updated ? [updated] : []), body);
  const last = lastHome();
  if (last && last.rows.length > 0) {
    drawRows(last);
    settle();
  } else body.replaceChildren(homeBones());
  try {
    const home = await newHome((local) => {
      if (last?.rows.length || signal.aborted || covered()) return;
      drawRows(local);
      settle();
    });
    if (signal.aborted) return;
    if (home.failed && last?.rows.length) {
      if (!body.querySelector(".notice"))
        body.prepend(notice("The newest titles did not load.", drawing.show));
      return;
    }
    if (home.rows.length > 0) {
      const offsets = [...body.querySelectorAll(".strip")].map((strip) => strip.scrollLeft);
      drawRows(home);
      if (last)
        body.querySelectorAll(".strip").forEach((strip, i) => (strip.scrollLeft = offsets[i] ?? 0));
    }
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
    if (drawn.home && drawn.rows.length) {
      drawRows(drawn.home);
      body.prepend(notice(message(error), drawing.show));
      settle();
    } else body.replaceChildren(problem(message(error), drawing.show));
  }
}

// Reconcile the list after a successful save or progress acknowledgement. Never
// remount a sheet, steal focus from a filter or lose the position of a rail.
let changed = false;
function refreshLibrary() {
  if (!changed || covered() || tabs.hidden) return;
  changed = false;
  if (tab === "home") {
    const signal = loading.signal;
    void newHome()
      .then((home) => {
        if (signal.aborted || home.failed || !home.rows.length) return;
        if (covered()) {
          changed = true;
          return;
        }
        const focused = document.activeElement;
        const buttons = [...body.querySelectorAll("button")];
        const index = buttons.findIndex((button) => button === focused);
        remember();
        drawRows(home);
        settle();
        if (index >= 0) body.querySelectorAll("button")[index]?.focus({ preventScroll: true });
        return;
      })
      .catch(() => {});
  }
  if (tab === "list") {
    remember();
    void show();
  }
}
addEventListener("layersclosed", refreshLibrary);
addEventListener("librarychange", () => {
  changed = true;
  refreshLibrary();
});
/** @type {Promise<unknown>|undefined} */
let pairing;
addEventListener("popstate", () => {
  if (pairing) return;
  const wasOpen = covered();
  if (!wasOpen) remember();
  const restore = reconcile();
  if (restore === null) return;
  if (restore) {
    const place = here();
    const base = here(history.state.base);
    if (!covered() && !atCurrentPage(base)) void show(base);
    if (place.key) openTitle(place.key, history.state.layer);
    return;
  }
  if (covered()) return;
  if (wasOpen && atCurrentPage()) return refreshLibrary();
  if (wasOpen) remember();
  void show();
});
addEventListener("online", () => {
  if (!covered() && view.querySelector(".note, .notice")) void show();
});

/* Connecting */

/** @param {string} [words] */
function showPairing(words) {
  loading.abort();
  document.body.classList.add("pairing");
  tabs.hidden = true;
  pairing ??= resetLayers();
  const digits = h("input", {
    name: "code",
    inputmode: "numeric",
    autocomplete: "one-time-code",
    enterkeyhint: "go",
    placeholder: "000 000",
    maxlength: "12",
    required: true,
    "aria-describedby": "said",
  });
  const said = h("p", { id: "said", class: "bad", role: "alert" }, words ?? "");
  const connect = h("button", { class: "go", type: "submit" }, "Connect");
  const submit = async () => {
    if (digits.disabled) return;
    const code = digits.value.replace(/[\s-]/g, "");
    if (!/^\d{6}$/.test(code)) {
      said.textContent = "Enter the six digits shown on your computer.";
      digits.setAttribute("aria-invalid", "true");
      digits.focus();
      return;
    }
    digits.removeAttribute("aria-invalid");
    digits.disabled = connect.disabled = true;
    connect.textContent = "Connecting…";
    said.textContent = "";
    const locked = await pair({ code }, said);
    if (!digits.isConnected) return;
    if (locked) {
      connect.textContent = "Code locked";
      return;
    }
    digits.disabled = connect.disabled = false;
    connect.textContent = "Connect";
    digits.focus();
    digits.select();
  };
  digits.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text")?.trim();
    if (!text || !/^\d{3}[ -]?\d{3}$/.test(text)) return;
    event.preventDefault();
    digits.value = text;
    void submit();
  });
  view.replaceChildren(
    h(
      "div",
      { class: "pair" },
      h("span", { class: "kanna", "aria-hidden": "true" }),
      h("h1", {}, "Connect to Kunai"),
      h(
        "p",
        { class: "dim" },
        "On the same Wi-Fi, scan the QR code on your computer or enter its six digits.",
      ),
      h(
        "form",
        {
          submit: (event) => {
            event.preventDefault();
            void submit();
          },
        },
        h("label", {}, "Connection code", digits),
        connect,
      ),
      said,
    ),
  );
  scrollTo(0, 0);
  view.focus({ preventScroll: true });
}

/**
 * @param {{ code?: string, secret?: string }} attempt
 * @param {HTMLElement} [said]
 */
async function pair(attempt, said) {
  const controller = new AbortController();
  const limit = setTimeout(() => controller.abort(), 8000);
  const answer = await fetch("/api/pair", {
    method: "POST",
    body: JSON.stringify(attempt),
    signal: controller.signal,
  }).catch(() => null);
  if (answer?.ok) {
    clearTimeout(limit);
    await pairing;
    pairing = undefined;
    return show();
  }
  /** @type {PhoneError} */
  const answered = (await answer?.json().catch(() => null)) ?? {
    error: "Kunai did not answer. Check that it is still running.",
  };
  clearTimeout(limit);
  if (said) said.textContent = answered.error;
  else showPairing(answered.error);
  return answered.locked;
}

unpaired.show = () => showPairing();

const secret = location.hash.slice(1);
// Out of the address bar at once, so it is not shared or saved with a bookmark.
if (secret) history.replaceState(null, "", location.pathname + location.search);
void (secret ? pair({ secret }) : show());
