/**
 * The settings that matter on a phone.
 *
 * @import { PhoneSettings } from "../phone-types"
 */

import { h, message } from "./parts.js";
import { drawing, settle } from "./places.js";
import { problem } from "./states.js";
import { ask, inside } from "./talk.js";

const LANGUAGES = "en es pt fr de it nl pl tr ru ar hi id vi th ja ko zh".split(" ");
const names = new Intl.DisplayNames(["en"], { type: "language" });
/** The terminal can also ask every time, which is no language. @param {string} language */
export const languageName = (language) => {
  try {
    return names.of(language) ?? language;
  } catch {
    return "Ask in the terminal";
  }
};

/**
 * One choice from a few, in the phone's own picker.
 *
 * @param {string} label
 * @param {string} chosen
 * @param {readonly (readonly [string, string])[]} options
 * @param {(value: string) => unknown} change Answers false when it was not kept.
 */
export function choice(label, chosen, options, change) {
  const select = h("select", {}, ...options.map(([value, name]) => h("option", { value }, name)));
  select.value = chosen;
  let kept = chosen;
  select.addEventListener("change", async () => {
    const wish = select.value;
    select.disabled = true;
    if ((await change(wish)) === false) select.value = kept;
    else kept = wish;
    select.disabled = false;
  });
  return h("label", { class: "choice" }, h("span", {}, label), select);
}

/**
 * @param {HTMLElement} view
 * @param {AbortSignal} signal
 */
export async function showSettings(view, signal) {
  document.title = "Settings | Kunai";
  const body = h(
    "div",
    { class: "options" },
    h("p", { class: "dim", role: "status" }, "Loading settings…"),
  );
  view.replaceChildren(h("header", { class: "heading" }, h("h1", {}, "Settings")), body);
  const said = h("p", { class: "bad small", role: "alert" });
  /** @param {Partial<PhoneSettings>} change */
  const save = async (change) => {
    said.textContent = "";
    try {
      await ask("/api/settings", change);
      return true;
    } catch (error) {
      said.textContent = message(error);
      return false;
    }
  };
  /** @param {string} label @param {string} more @param {boolean} on @param {(on: boolean) => Promise<boolean>} change */
  const toggle = (label, more, on, change) => {
    const box = h("input", { type: "checkbox", role: "switch", checked: on });
    let kept = on;
    box.addEventListener("change", async () => {
      const wish = box.checked;
      box.disabled = true;
      if (await change(wish)) kept = wish;
      else box.checked = kept;
      box.disabled = false;
    });
    return h(
      "label",
      { class: "choice" },
      h("span", {}, label, h("small", { class: "dim" }, more)),
      box,
    );
  };
  try {
    /** @type {PhoneSettings} */
    const now = await ask("/api/settings", undefined, signal);
    if (signal.aborted) return;
    const known = LANGUAGES.includes(now.subtitles) || now.subtitles === "none";
    body.replaceChildren(
      h("h2", {}, "Language"),
      choice(
        "Subtitles",
        now.subtitles,
        [
          ["none", "Off"],
          ...(known ? LANGUAGES : [now.subtitles, ...LANGUAGES]).map(
            (language) => /** @type {const} */ ([language, languageName(language)]),
          ),
        ],
        (subtitles) => save({ subtitles }),
      ),
      choice(
        "Anime audio",
        now.animeAudio,
        [
          ["original", "Japanese"],
          ["dub", "English dub"],
        ],
        (audio) => save({ animeAudio: audio === "dub" ? "dub" : "original" }),
      ),
      h("h2", {}, "Playback"),
      toggle("Play the next episode", "Starts by itself when one ends", now.autoNext, (autoNext) =>
        save({ autoNext }),
      ),
      toggle(
        "Skip intros",
        "Where Kunai knows when they start and end",
        now.skipIntro,
        (skipIntro) => save({ skipIntro }),
      ),
      toggle(
        "Skip filler episodes",
        "Next goes past anime episodes that are filler",
        now.skipFillerEpisodes,
        (skipFillerEpisodes) => save({ skipFillerEpisodes }),
      ),
      toggle(
        "Skip recap episodes",
        "Next goes past anime episodes that only look back",
        now.skipRecapEpisodes,
        (skipRecapEpisodes) => save({ skipRecapEpisodes }),
      ),
      said,
      h(
        "p",
        { class: "small dim" },
        inside
          ? "Your list, history and settings stay on this iPhone."
          : "These belong to the Kunai you are connected to, so they change there too.",
      ),
    );
    settle();
  } catch (error) {
    if (!signal.aborted) body.replaceChildren(problem(message(error), drawing.show));
  }
}
