/**
 * Watch stats: hours, streak, and most watched.
 *
 * @import { PhoneStats, PhoneStatsRange } from "../phone-types"
 */

import { sheet } from "./layers.js";
import { h, message } from "./parts.js";
import { problem } from "./states.js";
import { ask } from "./talk.js";

/** @type {readonly { id: PhoneStatsRange, label: string }[]} */
const RANGES = [
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "all", label: "All time" },
];

/** @param {number} seconds */
function formatHours(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours >= 100) return `${hours}h`;
  if (hours === 0) return `${minutes}m`;
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

/** @param {number} count */
function formatDays(count) {
  return count === 1 ? "1 day" : `${count} days`;
}

/**
 * @param {PhoneStats} stats
 * @param {HTMLElement} body
 */
function renderStats(stats, body) {
  if (stats.totalSeconds === 0 && stats.completedEpisodes === 0) {
    body.replaceChildren(h("p", { class: "dim small" }, "Nothing watched in this range yet."));
    return;
  }
  const peak = Math.max(...stats.topShows.map((show) => show.totalSeconds), 1);
  const fact = (/** @type {string} */ label, /** @type {string} */ value) =>
    h("div", { class: "stat-card" }, h("strong", {}, value), h("small", { class: "dim" }, label));
  body.replaceChildren(
    h(
      "div",
      { class: "stat-hero" },
      h("strong", {}, formatHours(stats.totalSeconds)),
      h("span", { class: "dim small" }, "watched"),
    ),
    h(
      "div",
      { class: "stat-grid" },
      fact("Streak", formatDays(stats.streakDays)),
      fact("Longest streak", formatDays(stats.longestStreak)),
      fact("Finished", `${stats.completedEpisodes}`),
      fact("Active days", `${stats.activeDays}`),
    ),
    ...(stats.topShows.length > 0
      ? [
          h("h3", { class: "stat-title" }, "Most watched"),
          h(
            "ul",
            { class: "stat-list" },
            ...stats.topShows.map((show) => {
              const bar = h("i");
              bar.style.width = `${Math.max(4, Math.round((show.totalSeconds / peak) * 100))}%`;
              const meta = [
                show.episodeCount > 1 ? `${show.episodeCount} ep` : "",
                formatHours(show.totalSeconds),
              ]
                .filter(Boolean)
                .join(", ");
              return h(
                "li",
                { class: "stat-show" },
                h(
                  "div",
                  { class: "stat-show-head" },
                  h("span", {}, show.title),
                  h("small", { class: "dim" }, meta),
                ),
                h("span", { class: "stat-bar", "aria-hidden": "true" }, bar),
              );
            }),
          ),
        ]
      : []),
  );
}

export function openStats() {
  const sheetController = new AbortController();
  /** @type {AbortController | null} */
  let requestController = null;
  let serial = 0;
  /** @type {PhoneStatsRange} */
  let range = "30d";
  const body = h("div", { class: "stat-body" }, h("p", { class: "dim small" }, "Loading…"));
  const buttons = RANGES.map(({ id, label }) => ({
    id,
    button: h(
      "button",
      {
        class: "chip",
        type: "button",
        role: "tab",
        "data-focus-key": `stats:${id}`,
        "aria-selected": String(range === id),
        click: () => {
          if (range === id) return;
          range = id;
          void load();
        },
      },
      label,
    ),
  }));
  const tabs = h(
    "div",
    { class: "stat-tabs", role: "tablist", "aria-label": "Stats range" },
    ...buttons.map((entry) => entry.button),
  );

  const load = async () => {
    for (const entry of buttons) {
      entry.button.setAttribute("aria-selected", String(range === entry.id));
    }
    requestController?.abort();
    requestController = new AbortController();
    const { signal } = requestController;
    const mine = ++serial;
    try {
      /** @type {PhoneStats} */
      const stats = await ask(`/api/stats?range=${encodeURIComponent(range)}`, undefined, signal);
      if (sheetController.signal.aborted || signal.aborted || mine !== serial) return;
      renderStats(stats, body);
    } catch (error) {
      if (sheetController.signal.aborted || signal.aborted || mine !== serial) return;
      body.replaceChildren(problem(message(error), () => void load()));
    }
  };

  sheet("Watch stats", h("div", { class: "source" }, tabs, body), () => {
    sheetController.abort();
    requestController?.abort();
  });
  void load();
}
