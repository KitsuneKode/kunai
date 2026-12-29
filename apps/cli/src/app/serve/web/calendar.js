/**
 * Release calendar: what is out today and this week, your titles first.
 *
 * @import { PhoneCalendar, PhoneCalendarItem, PhoneCalendarTab } from "../phone-types"
 */

import { h, message, picture } from "./parts.js";
import { drawing, go, settle } from "./places.js";
import { calendarBones, notice, problem, showSlowWords } from "./states.js";
import { ask, cards } from "./talk.js";

/** @type {readonly { id: PhoneCalendarTab, label: string }[]} */
const CALENDAR_TABS = [
  { id: "all", label: "All" },
  { id: "yours", label: "Yours" },
  { id: "anime", label: "Anime" },
  { id: "series", label: "Series" },
  { id: "films", label: "Films" },
];

const TIE_LABEL = {
  following: "Following",
  saved: "My list",
  watching: "Watching",
};

const EMPTY_LABEL = {
  all: "Nothing airing this week.",
  yours: "None of your titles air this week.",
  anime: "No anime airing this week.",
  series: "No series airing this week.",
  films: "No films releasing this week.",
};

/** @type {PhoneCalendarTab} */
let activeTab = "all";
/** @type {AbortController | null} */
let tabRequest = null;

/** @param {PhoneCalendarItem} item @param {boolean} isYoursGroup */
function calendarRow(item, isYoursGroup) {
  cards.set(item.card.key, item.card);
  const tieLabel = item.watched
    ? "Watched"
    : item.tie === "following"
      ? "Following"
      : !isYoursGroup && activeTab !== "yours" && item.tie
        ? TIE_LABEL[item.tie]
        : "";
  const meta = [item.part, item.when, tieLabel].filter(Boolean).join(", ");
  return h(
    "li",
    {},
    h(
      "button",
      {
        class: item.watched ? "calendar-row watched" : "calendar-row",
        type: "button",
        click: () => go({ view: "title", key: item.card.key }),
      },
      h("span", { class: "calendar-poster" }, picture(item.card.poster)),
      h(
        "span",
        { class: "calendar-copy" },
        h("strong", {}, item.card.title),
        h("small", { class: "dim" }, meta),
      ),
    ),
  );
}

/**
 * Draws the release calendar tabs and schedule inside `host` (used inside My list).
 *
 * @param {HTMLElement} host
 * @param {AbortSignal} signal
 */
export async function renderCalendar(host, signal) {
  tabRequest?.abort();
  const mine = new AbortController();
  tabRequest = mine;
  const onAbort = () => mine.abort();
  signal.addEventListener("abort", onAbort, { once: true });

  const body = h("div", { class: "calendar-body" }, calendarBones());
  const stopSlow = showSlowWords(body, "Loading calendar…", mine.signal);
  const tabBar = h(
    "div",
    { class: "calendar-tabs", role: "tablist", "aria-label": "Calendar filter" },
    ...CALENDAR_TABS.map(({ id, label }) =>
      h(
        "button",
        {
          class: "chip",
          type: "button",
          role: "tab",
          "aria-selected": String(activeTab === id),
          click: () => {
            if (activeTab === id) return;
            activeTab = id;
            void renderCalendar(host, signal);
          },
        },
        label,
      ),
    ),
  );
  host.replaceChildren(tabBar, body);
  try {
    /** @type {PhoneCalendar} */
    const data = await ask(
      `/api/calendar?${new URLSearchParams({ tab: activeTab })}`,
      undefined,
      mine.signal,
    );
    stopSlow();
    if (signal.aborted || mine.signal.aborted) return;
    const notes = [];
    if (data.stale) notes.push(notice("Offline. Showing your last saved calendar.", drawing.show));
    else if (data.missing && data.missing.length > 0)
      notes.push(notice(`Some schedules did not load (${data.missing.join(", ")}).`, drawing.show));
    if (data.groups.length === 0) {
      body.replaceChildren(
        ...notes,
        h("p", { class: "dim calendar-empty" }, EMPTY_LABEL[data.tab]),
      );
      settle();
      return;
    }
    body.replaceChildren(
      ...notes,
      ...data.groups.map((group) => {
        const isYoursGroup = group.label.startsWith("Yours");
        return h(
          "section",
          { class: "row" },
          h("h2", {}, group.label),
          h(
            "ul",
            { class: "calendar-list" },
            ...group.items.map((item) => calendarRow(item, isYoursGroup)),
          ),
        );
      }),
    );
    settle();
  } catch (error) {
    stopSlow();
    if (!signal.aborted && !mine.signal.aborted)
      body.replaceChildren(problem(message(error), () => void renderCalendar(host, signal)));
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/**
 * @param {HTMLElement} view
 * @param {AbortSignal} signal
 */
export async function showCalendar(view, signal) {
  document.title = "Calendar | Kunai";
  const host = h("div");
  view.replaceChildren(
    h("header", { class: "heading" }, h("h1", { tabindex: "-1" }, "Calendar")),
    host,
  );
  await renderCalendar(host, signal);
}
