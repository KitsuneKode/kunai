/**
 * The episodes of a series, on its own page and under the player.
 *
 * @import { PhoneEpisode, PhoneEpisodeRef } from "../phone-types"
 */

import { flips, h, icon, message, meter, picture } from "./parts.js";
import { episodeBones, problem } from "./states.js";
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
 * The episodes either side of one, across seasons.
 *
 * @param {string} key
 * @param {readonly number[]} seasons
 * @param {PhoneEpisodeRef} ref
 * @param {AbortSignal} signal
 * @returns {Promise<{ before?: PhoneEpisodeRef, after?: PhoneEpisodeRef }>}
 */
export async function around(key, seasons, ref, signal) {
  const episodes = await episodesOf(key, ref.season, signal);
  const at = episodes.findIndex((episode) => same(episode, ref));
  if (at === -1) return {};
  const season = seasons.indexOf(ref.season);
  const next = seasons[season + 1];
  // Specials come before the first season and lead nowhere.
  const last = ref.season > 1 ? seasons[season - 1] : undefined;
  return {
    before: episodes[at - 1] ?? (last ? (await episodesOf(key, last, signal)).at(-1) : undefined),
    after:
      episodes[at + 1] ??
      (next && ref.season > 0 ? (await episodesOf(key, next, signal))[0] : undefined),
  };
}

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
 * @param {boolean} playing
 * @param {() => void} click
 * @param {(on: boolean) => void} ticked
 */
function episodeRow(key, episode, playing, click, ticked) {
  const facts = [
    playing ? "Playing" : undefined,
    episode.minutes ? `${episode.minutes} min` : undefined,
  ].filter((fact) => fact !== undefined);
  return h(
    "div",
    { class: `episode${playing ? " playing" : ""}` },
    h(
      "button",
      { class: "episode-play", type: "button", click },
      h(
        "span",
        { class: "still" },
        String(episode.episode),
        picture(episode.still),
        meter(episode.finished ? 1 : episode.progress),
      ),
      h(
        "span",
        {},
        h("strong", {}, `${episode.episode}. ${episode.name}`),
        facts.length > 0 && h("small", { class: "dim small" }, facts.join(", ")),
      ),
    ),
    tick(key, episode, ticked),
  );
}

/**
 * @param {{ key: string, seasons: readonly number[], at: PhoneEpisodeRef, playing?: boolean, choose: (episode: PhoneEpisode) => void, signal: AbortSignal }} input
 */
export function episodeList({ key, seasons, at, playing = false, choose, signal }) {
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
      const episodes = await episodesOf(key, season, signal);
      if (stale()) return;
      if (episodes.length === 0)
        return list.replaceChildren(h("div", { class: "note dim" }, "No episodes listed yet."));
      const count = episodes.length > PART * 1.2 ? Math.ceil(episodes.length / PART) : 0;
      const rows = h("div");
      const parts = h("div", { class: "seasons ranges", role: "group", "aria-label": "Episodes" });
      /** @param {number} part */
      const draw = (part) => {
        for (const [index, button] of [...parts.children].entries())
          button.setAttribute("aria-pressed", String(index === part));
        const first = part * PART;
        rows.replaceChildren(
          ...episodes.slice(first, count > 0 ? first + PART : undefined).map((episode, index) =>
            episodeRow(
              key,
              episode,
              playing && same(episode, at),
              () => choose(episode),
              // The other parts are drawn again from here.
              (finished) =>
                (episodes[first + index] = {
                  ...episode,
                  finished: finished || undefined,
                }),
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
            `${first?.episode} to ${(last ?? episodes.at(-1))?.episode}`,
          ),
        );
      }
      const here = count > 0 ? episodes.findIndex((episode) => same(episode, at)) : 0;
      list.replaceChildren(...(count > 0 ? [parts] : []), rows);
      const part = Math.max(0, Math.floor(here / PART));
      draw(part);
      const chosen = parts.children[part];
      if (chosen instanceof HTMLElement) parts.scrollLeft = chosen.offsetLeft - 16;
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
  void load(seasons.includes(at.season) ? at.season : (seasons[0] ?? 1));
  return h("section", { class: "episodes", "aria-label": "Episodes" }, picker, list);
}
