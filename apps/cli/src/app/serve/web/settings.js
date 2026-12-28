/**
 * The settings that matter on a phone.
 *
 * @import { PhoneAudio, PhonePlay, PhoneSettings } from "../phone-types"
 */

import { h, message } from "./parts.js";
import { drawing, settle } from "./places.js";
import { problem } from "./states.js";
import { soundtrack } from "./stream.js";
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
  const select = h(
    "select",
    { "aria-label": label },
    ...options.map(([value, name]) => h("option", { value }, name)),
  );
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
    const subtitleOptions = (/** @type {string} */ current) => {
      const known = LANGUAGES.includes(current) || current === "none";
      return [
        /** @type {const} */ (["none", "Off"]),
        ...(known ? LANGUAGES : [current, ...LANGUAGES]).map(
          (language) => /** @type {const} */ ([language, languageName(language)]),
        ),
      ];
    };
    body.replaceChildren(
      h("h2", {}, "Language"),
      choice("Movie subtitles", now.movieSubtitles, subtitleOptions(now.movieSubtitles), (value) =>
        save({ movieSubtitles: value }),
      ),
      choice(
        "Series subtitles",
        now.seriesSubtitles,
        subtitleOptions(now.seriesSubtitles),
        (value) => save({ seriesSubtitles: value }),
      ),
      choice("Anime subtitles", now.animeSubtitles, subtitleOptions(now.animeSubtitles), (value) =>
        save({ animeSubtitles: value }),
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

/**
 * @param {PhonePlay} play
 * @param {HTMLVideoElement} video
 * @param {string | undefined} played
 * @param {(wish: { source?: string, audio?: PhoneAudio }) => void} pick
 * @param {() => void} swap
 */
export function playbackChoices(play, video, played, pick, swap) {
  const sound = soundtrack(video);
  const tracks = [...video.textTracks];
  const shown = tracks.findIndex(({ mode }) => mode === "showing");
  const chosen = video.readyState > 0 ? shown : play.showSubtitles ? 0 : -1;
  // After the ones Kunai found come those the film brings itself.
  const subtitleNames = tracks.flatMap(({ kind, label, language }, index) =>
    kind === "metadata" || kind === "chapters"
      ? []
      : [
          /** @type {const} */ ([
            String(index),
            play.subtitles[index]?.label || label || language || "In the video",
          ]),
        ],
  );
  return h(
    "div",
    { class: "choices" },
    subtitleNames.length > 0
      ? choice("Subtitles", String(chosen), [["-1", "Off"], ...subtitleNames], (value) => {
          for (const [index, track] of [...video.textTracks].entries()) {
            if (track.kind !== "metadata")
              track.mode = index === Number(value) ? "showing" : "disabled";
          }
        })
      : null,
    sound.tracks.length > 1
      ? choice(
          "Audio track",
          String(Math.max(0, sound.selected)),
          sound.tracks.map((track, index) => {
            const language =
              track.language && track.language !== "und" ? languageName(track.language) : "";
            const label = track.label && track.label !== language ? track.label : "";
            return [
              String(index),
              [language, label].filter(Boolean).join(" · ") || "Track " + (index + 1),
            ];
          }),
          (value) => sound.choose(Number(value)),
        )
      : !play.audio
        ? h(
            "p",
            { class: "small dim" },
            "No alternate audio in this stream. Try another source for a different language.",
          )
        : null,
    play.audio
      ? choice(
          "Audio",
          play.audio,
          [
            ["original", "Japanese"],
            ["dub", "English dub"],
          ],
          (audio) => pick({ audio: audio === "dub" ? "dub" : "original" }),
        )
      : null,
    play.sources.length > 1
      ? choice(
          "Source",
          play.sourceId,
          play.sources.map(
            ({ id, name }) =>
              /** @type {const} */ ([id, played === id ? name + " · Played" : name]),
          ),
          (source) => pick({ source }),
        )
      : null,
    choice(
      "Speed",
      String(video.playbackRate),
      [0.75, 1, 1.25, 1.5, 2].map(
        (rate) => /** @type {const} */ ([String(rate), rate === 1 ? "Normal" : `${rate} times`]),
      ),
      (rate) => {
        video.defaultPlaybackRate = video.playbackRate = Number(rate);
      },
    ),
    h(
      "button",
      {
        class: "quiet",
        click: swap,
      },
      "Try another version",
    ),
  );
}
