/**
 * Watch stats: hours, streak, and most watched.
 *
 * @import { PhoneStats, PhoneStatsRange } from "../phone-types"
 */

import { sheet } from "./layers.js";
import { h, message } from "./parts.js";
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
    h(
      "div",
      { class: "stat-card" },
      h("strong", {}, value),
      h("small", { class: "dim" }, label),
    );
  const streakLabel =
    stats.streakDays > 0
      ? `${stats.streakDays}d`
      : stats.longestStreak > 0
        ? `0d`
        : "0d";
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
      fact("Streak", streakLabel),
      fact("Longest streak", `${stats.longestStreak}d`),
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
                .join(" · ");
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
  const controller = new AbortController();
  /** @type {PhoneStatsRange} */
  let range = "30d";
  const body = h("div", { class: "stat-body" }, h("p", { class: "dim small" }, "Loading…"));
  const tabs = h("div", { class: "calendar-tabs", role: "tablist", "aria-label": "Stats range" });

  const load = async () => {
    tabs.replaceChildren(
      ...RANGES.map(({ id, label }) =>
        h(
          "button",
          {
            class: "chip",
            type: "button",
            role: "tab",
            "aria-selected": String(range === id),
            click: () => {
              if (range === id) return;
              range = id;
              void load();
            },
          },
          label,
        ),
      ),
    );
    try {
      /** @type {PhoneStats} */
      const stats = await ask(`/api/stats?range=${encodeURIComponent(range)}`, undefined, controller.signal);
      if (!controller.signal.aborted) renderStats(stats, body);
    } catch (error) {
      if (!controller.signal.aborted) {
        body.replaceChildren(h("p", { class: "bad small", role: "alert" }, message(error)));
      }
    }
  };

  sheet("Watch stats", h("div", { class: "source" }, tabs, body), () => controller.abort());
  void load();
}
