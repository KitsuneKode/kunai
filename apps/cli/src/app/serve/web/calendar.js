/**
 * Release calendar: what is out today and this week, your titles first.
 *
 * @import { PhoneCalendar, PhoneCalendarItem, PhoneCalendarTab } from "../phone-types"
 */

import { h, message, picture } from "./parts.js";
import { drawing, go, settle } from "./places.js";
import { notice, problem, searchBones } from "./states.js";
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

/** @param {PhoneCalendarItem} item */
function calendarRow(item) {
  cards.set(item.card.key, item.card);
  const meta = [
    item.part,
    item.when,
    item.watched ? "Watched" : item.tie ? TIE_LABEL[item.tie] : "",
  ]
    .filter(Boolean)
    .join(" · ");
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
 * @param {HTMLElement} view
 * @param {AbortSignal} signal
 */
export async function showCalendar(view, signal) {
  document.title = "Calendar | Kunai";
  const body = h("div", { class: "calendar-body" }, searchBones());
  const summary = h("p", { class: "small dim calendar-summary", hidden: true });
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
            void showCalendar(view, signal);
          },
        },
        label,
      ),
    ),
  );
  view.replaceChildren(
    h("header", { class: "heading" }, h("h1", { tabindex: "-1" }, "Calendar")),
    tabBar,
    summary,
    body,
  );
  try {
    /** @type {PhoneCalendar} */
    const data = await ask(
      `/api/calendar?${new URLSearchParams({ tab: activeTab })}`,
      undefined,
      signal,
    );
    if (signal.aborted) return;
    if (data.summary) {
      summary.textContent = data.summary;
      summary.hidden = false;
    } else {
      summary.hidden = true;
    }
    const notes = [];
    if (data.stale) notes.push(notice("Offline. Showing your last saved calendar.", drawing.show));
    else if (data.missing && data.missing.length > 0)
      notes.push(
        notice(`Some schedules did not load (${data.missing.join(", ")}).`, drawing.show),
      );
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
      ...data.groups.map((group) =>
        h(
          "section",
          { class: "row" },
          h("h2", {}, group.label),
          h("ul", { class: "calendar-list" }, ...group.items.map(calendarRow)),
        ),
      ),
    );
    settle();
  } catch (error) {
    if (!signal.aborted) body.replaceChildren(problem(message(error), drawing.show));
  }
}
