/**
 * The episodes of a series, on its own page and under the player.
 *
 * @import { PhoneAround, PhoneEpisode, PhoneEpisodeRef, PhoneMark, PhoneMarks } from "../phone-types"
 */

import { downloadsSupported, queueDownload } from "./downloads.js";
import { dismiss, sheet } from "./layers.js";
import { flips, guardTap, h, icon, message, meter, picture } from "./parts.js";
import { episodeBones, problem, showSlowWords } from "./states.js";
import { ask } from "./talk.js";

/** @param {string} key @param {number} season @param {AbortSignal} [signal] @returns {Promise<PhoneEpisode[]>} */
export const episodesOf = async (key, season, signal) =>
  (
    await ask(
      `/api/episodes?${new URLSearchParams({ key, season: String(season) })}`,
      undefined,
      signal,
    )
  ).episodes;

/** A long anime comes in parts of this many, so the rest of the page stays within reach. */
const PART = 50;

/** @param {PhoneEpisodeRef} one @param {PhoneEpisodeRef | undefined} other */
const same = (one, other) => one.season === other?.season && one.episode === other.episode;

/**
 * Where Previous and Next lead from one, across seasons.
 *
 * @param {string} key
 * @param {PhoneEpisodeRef} ref
 * @param {AbortSignal} [signal]
 * @returns {Promise<PhoneAround>}
 */
export const around = (key, { season, episode }, signal) =>
  ask(
    `/api/around?${new URLSearchParams({ key, season: String(season), episode: String(episode) })}`,
    undefined,
    signal,
  );

/** Which are filler or a recap. Kunai may have to look that up first. @param {string} key @param {AbortSignal} signal @returns {Promise<PhoneMarks>} */
export const marksOf = (key, signal) =>
  ask(`/api/marks?${new URLSearchParams({ key })}`, undefined, signal);

/** @type {Record<PhoneMark, string>} */
const MARKS = { filler: "Filler", recap: "Recap" };

/** @param {string} key @param {PhoneEpisode} episode @param {(on: boolean) => void} ticked */
function tick(key, episode, ticked) {
  const button = h("button", { class: "step tick", type: "button" }, icon("done"));
  const { season, episode: number } = episode;
  button.setAttribute("aria-label", `Episode ${number} watched`);
  return flips(
    button,
    episode.finished === true,
    (on) => button.setAttribute("aria-pressed", String(on)),
    async (on) => {
      await ask("/api/watched", { key, season, episode: number, on });
      ticked(on);
    },
  );
}

/**
 * @param {string} key
 * @param {PhoneEpisode} episode
 * @param {PhoneMark | undefined} mark
 * @param {boolean} playing
 * @param {() => void} click
 * @param {(on: boolean) => void} ticked
 */
function episodeRow(key, episode, mark, playing, click, ticked) {
  const facts = [
    playing ? "Playing" : undefined,
    mark && MARKS[mark],
    episode.minutes ? `${episode.minutes} min` : undefined,
    episode.airDate,
  ].filter(Boolean);
  return h(
    "div",
    { class: `episode${playing ? " playing" : ""}` },
    h(
      "button",
      {
        class: "episode-play",
        type: "button",
        click: () => {
          if (!guardTap(`ep:${key}:${episode.season}:${episode.episode}`)) return;
          click();
        },
      },
      h(
        "span",
        { class: "still", "aria-hidden": "true" },
        String(episode.episode),
        picture(episode.still),
        meter(episode.finished ? 1 : episode.progress),
      ),
      h(
        "span",
        {},
        h("strong", {}, `${episode.episode}. ${episode.name}`),
        facts.length > 0 && h("small", { class: "dim small" }, facts.join(" · ")),
      ),
    ),
    !playing && downloadsSupported()
      ? (() => {
          const btn = h(
            "button",
            {
              class: "step",
              type: "button",
              "aria-label": `Download episode ${episode.episode}`,
              click: async () => {
                if (btn.disabled) return;
                btn.disabled = true;
                try {
                  const note = h("p", { class: "small dim", role: "status" });
                  sheet(`Download E${episode.episode}`, h("div", { class: "source" }, note));
                  await queueDownload(
                    key,
                    { season: episode.season, episode: episode.episode },
                    note,
                  );
                } finally {
                  btn.disabled = false;
                }
              },
            },
            icon("download"),
          );
          return btn;
        })()
      : null,
    tick(key, episode, ticked),
  );
}

/**
 * @param {{ key: string, seasons: readonly number[], at: PhoneEpisodeRef, playing?: boolean, choose: (episode: PhoneEpisode) => void, signal: AbortSignal }} input
 */
export function episodeList({ key, seasons, at, playing = false, choose, signal }) {
  const list = h("div");
  const picker = h("div", { class: "seasons", role: "group", "aria-label": "Season" });
  const about = h("p", { class: "small dim" });
  const undoBar = h("div", { class: "undo-bar", role: "status", hidden: true });
  /** @type {PhoneMarks["marks"]} */
  let marks = [];
  let newest = 0;
  let activeSeason = seasons.includes(at.season) ? at.season : (seasons[0] ?? 1);
  let activePart = 0;
  let redraw = () => {};
  /** @type {PhoneEpisode[]} */
  let currentEpisodes = [];

  const markSeasonLabel = h("span", {}, "Mark season watched");
  const markSeasonButton = h(
    "button",
    {
      class: "quiet",
      type: "button",
      click: () =>
        void bulkMark(
          { scope: "season", season: activeSeason },
          activeSeason === 0
            ? "Specials marked watched."
            : `Season ${activeSeason} marked watched.`,
        ),
    },
    icon("done"),
    markSeasonLabel,
  );
  const markUpToButton = h(
    "button",
    {
      class: "quiet",
      type: "button",
      click: () => {
        if (currentEpisodes.length === 0) return;
        const choices = h(
          "div",
          { class: "upto-list" },
          h("p", { class: "small dim" }, "Choose the last episode you finished."),
          ...currentEpisodes.map((episode) =>
            h(
              "button",
              {
                class: "quiet upto-choice",
                type: "button",
                click: () => {
                  dismiss();
                  void bulkMark(
                    { scope: "up-to", season: episode.season, episode: episode.episode },
                    `Marked through episode ${episode.episode} watched.`,
                  );
                },
              },
              h("span", {}, `${episode.episode}. ${episode.name}`),
              episode.finished ? icon("done") : null,
            ),
          ),
        );
        sheet("Mark watched up to…", choices);
      },
    },
    "Mark watched up to…",
  );

  const bulkBar = playing
    ? null
    : h("div", { class: "episode-bulk", hidden: true }, markSeasonButton, markUpToButton);

  const syncBulkButtons = () => {
    const empty = currentEpisodes.length === 0;
    const allWatched = !empty && currentEpisodes.every((episode) => episode.finished === true);
    if (bulkBar) bulkBar.hidden = empty;
    markSeasonButton.disabled = empty || allWatched;
    markSeasonButton.setAttribute("aria-pressed", String(allWatched));
    markSeasonLabel.textContent = allWatched
      ? activeSeason === 0
        ? "Specials watched"
        : "Season watched"
      : "Mark season watched";
    markUpToButton.disabled = empty || allWatched;
    markUpToButton.hidden = allWatched;
  };
  syncBulkButtons();

  /** @param {Record<string, unknown>} payload @param {string} label */
  const bulkMark = async (payload, label) => {
    try {
      /** @type {{ undoId?: string, count?: number }} */
      const result = await ask("/api/watched-bulk", { key, ...payload });
      if (result.undoId) {
        const undoId = result.undoId;
        undoBar.replaceChildren(
          h("span", {}, label),
          h(
            "button",
            {
              class: "quiet",
              type: "button",
              click: async () => {
                try {
                  await ask("/api/watched-undo", { undoId, key });
                  undoBar.hidden = true;
                  if (playing) void load(activeSeason, true);
                } catch (error) {
                  undoBar.replaceChildren(h("span", { class: "bad small" }, message(error)));
                }
              },
            },
            "Undo",
          ),
        );
        undoBar.hidden = false;
      }
      if (playing) void load(activeSeason, true);
    } catch (error) {
      undoBar.replaceChildren(h("span", { class: "bad small" }, message(error)));
      undoBar.hidden = false;
    }
  };
  /** @param {number} season */
  const load = async (season, refresh = false) => {
    activeSeason = season;
    let stopSlow = () => {};
    if (!refresh) {
      activePart = 0;
      redraw = () => {};
      currentEpisodes = [];
      syncBulkButtons();
      list.replaceChildren(episodeBones());
      stopSlow = showSlowWords(list, "Loading episodes…", signal);
    }
    newest += 1;
    const mine = newest;
    const stale = () => signal.aborted || mine !== newest;
    for (const button of picker.children)
      button.setAttribute(
        "aria-pressed",
        String(button.getAttribute("data-season") === String(season)),
      );
    try {
      const episodes = await episodesOf(key, season, signal);
      stopSlow();
      if (stale()) return;
      currentEpisodes = episodes;
      syncBulkButtons();
      if (episodes.length === 0)
        return list.replaceChildren(h("div", { class: "note dim" }, "No episodes listed yet."));
      const count = episodes.length > PART * 1.2 ? Math.ceil(episodes.length / PART) : 0;
      const rows = h("div");
      const parts = h("div", { class: "seasons ranges", role: "group", "aria-label": "Episodes" });
      /** @param {number} part */
      const draw = (part) => {
        activePart = part;
        for (const [index, button] of [...parts.children].entries())
          button.setAttribute("aria-pressed", String(index === part));
        redraw = () => draw(part);
        const first = part * PART;
        rows.replaceChildren(
          ...episodes.slice(first, count > 0 ? first + PART : undefined).map((episode, index) =>
            episodeRow(
              key,
              episode,
              marks.find((one) => same(one, episode))?.mark,
              playing && same(episode, at),
              () => choose(episode),
              // The other parts are drawn again from here.
              (finished) => {
                episodes[first + index] = {
                  ...episode,
                  finished: finished || undefined,
                };
                syncBulkButtons();
              },
            ),
          ),
        );
      };
      for (let part = 0; part < count; part += 1) {
        const [first, last] = [episodes[part * PART], episodes[(part + 1) * PART - 1]];
        parts.append(
          h(
            "button",
            { type: "button", click: () => draw(part) },
            `${first?.episode} to ${(last ?? episodes[episodes.length - 1])?.episode}`,
          ),
        );
      }
      const here = count > 0 ? episodes.findIndex((episode) => same(episode, at)) : 0;
      list.replaceChildren(...(count > 0 ? [parts] : []), rows);
      const part = Math.max(0, refresh ? Math.min(activePart, count - 1) : Math.floor(here / PART));
      draw(part);
      const chosen = parts.children[part];
      if (chosen instanceof HTMLElement) parts.scrollLeft = chosen.offsetLeft - 16;
    } catch (error) {
      stopSlow();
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
  void load(activeSeason);
  if (!playing)
    addEventListener(
      "librarychange",
      (event) => {
        if (event instanceof CustomEvent && event.detail === key) void load(activeSeason, true);
      },
      { signal },
    );
  // The list does not wait for this, and is as good without it.
  const mark = async () => {
    const found = await marksOf(key, signal).catch(() => null);
    if (!found || signal.aborted) return;
    ({ marks } = found);
    about.textContent = found.count ?? found.missing ?? "";
    if (marks.length > 0) redraw();
  };
  void mark();
  return h(
    "section",
    { class: "episodes", "aria-label": "Episodes" },
    picker,
    about,
    list,
    bulkBar,
    undoBar,
  );
}
