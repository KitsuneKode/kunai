/**
 * The settings that matter on a phone.
 *
 * @import { PhoneAudio, PhonePlay, PhoneSettings } from "../phone-types"
 */

import { backupSection } from "./backup.js";
import { dismiss, sheet } from "./layers.js";
import { h, message } from "./parts.js";
import { drawing, settle } from "./places.js";
import { SLEEP_OPTIONS } from "./sleep.js";
import { openSources } from "./sources.js";
import { problem } from "./states.js";
import { quality, soundtrack, subtitleMenus } from "./stream.js";
import { syncSection } from "./sync.js";
import { app, ask, inside } from "./talk.js";
import { updateSection } from "./updates.js";

const QUALITIES = /** @type {const} */ ([
  ["best", "Best available"],
  ["2160p", "2160p (4K)"],
  ["1440p", "1440p"],
  ["1080p", "1080p"],
  ["720p", "720p"],
  ["480p", "480p"],
]);
const ANIME_TITLES = /** @type {const} */ ([
  ["english", "English"],
  ["romaji", "Romaji"],
  ["native", "Japanese"],
  ["provider", "As source has it"],
]);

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
 * @param {string} [ariaLabel]
 */
export function choice(label, chosen, options, change, ariaLabel = label) {
  const select = h(
    "select",
    { "aria-label": ariaLabel },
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
    const audioOptions = (/** @type {string} */ current) => {
      const known = LANGUAGES.includes(current) || current === "original" || current === "dub";
      return [
        /** @type {const} */ (["original", "Original"]),
        /** @type {const} */ (["dub", "Any dub"]),
        ...(known ? LANGUAGES : [current, ...LANGUAGES]).map(
          (language) => /** @type {const} */ ([language, languageName(language)]),
        ),
      ];
    };
    const clearButton = h(
      "button",
      {
        class: "quiet",
        type: "button",
        click: () => {
          const note = h(
            "p",
            { class: "small", role: "status" },
            "Remove everything from your watch history and continue watching?",
          );
          const confirm = h(
            "div",
            { class: "source" },
            note,
            h(
              "button",
              {
                class: "go",
                type: "button",
                click: async () => {
                  try {
                    await ask("/api/clear-history", { confirm: true });
                    dispatchEvent(new Event("librarychange"));
                    dismiss();
                    said.className = "ok small";
                    said.textContent = "Watch history cleared.";
                  } catch (error) {
                    note.classList.add("bad");
                    note.textContent = message(error);
                  }
                },
              },
              "Clear history",
            ),
            h("button", { class: "quiet", type: "button", click: dismiss }, "Keep"),
          );
          sheet("Clear watch history?", confirm);
        },
      },
      "Clear watch history",
    );
    body.replaceChildren(
      h("h2", {}, "Films"),
      choice(
        "Quality",
        now.movieQuality,
        QUALITIES,
        (value) => save({ movieQuality: /** @type {PhoneSettings["movieQuality"]} */ (value) }),
        "Film quality",
      ),
      choice(
        "Audio",
        now.movieAudio,
        audioOptions(now.movieAudio),
        (movieAudio) => save({ movieAudio }),
        "Film audio",
      ),
      choice(
        "Subtitles",
        now.movieSubtitles,
        subtitleOptions(now.movieSubtitles),
        (value) => save({ movieSubtitles: value }),
        "Film subtitles",
      ),
      h("h2", {}, "Series"),
      choice(
        "Quality",
        now.seriesQuality,
        QUALITIES,
        (value) => save({ seriesQuality: /** @type {PhoneSettings["seriesQuality"]} */ (value) }),
        "Series quality",
      ),
      choice(
        "Audio",
        now.seriesAudio,
        audioOptions(now.seriesAudio),
        (seriesAudio) => save({ seriesAudio }),
        "Series audio",
      ),
      choice(
        "Subtitles",
        now.seriesSubtitles,
        subtitleOptions(now.seriesSubtitles),
        (value) => save({ seriesSubtitles: value }),
        "Series subtitles",
      ),
      h("h2", {}, "Anime"),
      choice(
        "Quality",
        now.animeQuality,
        QUALITIES,
        (value) => save({ animeQuality: /** @type {PhoneSettings["animeQuality"]} */ (value) }),
        "Anime quality",
      ),
      choice(
        "Audio",
        now.animeAudio,
        [
          ["original", "Japanese"],
          ["dub", "English dub"],
        ],
        (audio) => save({ animeAudio: audio === "dub" ? "dub" : "original" }),
        "Anime audio",
      ),
      choice(
        "Subtitles",
        now.animeSubtitles,
        subtitleOptions(now.animeSubtitles),
        (value) => save({ animeSubtitles: value }),
        "Anime subtitles",
      ),
      choice(
        "Titles",
        now.animeTitlePreference,
        ANIME_TITLES,
        (value) =>
          save({
            animeTitlePreference: /** @type {PhoneSettings["animeTitlePreference"]} */ (value),
          }),
        "Anime titles",
      ),
      h("h2", {}, "Playback"),
      toggle(
        "Find missing subtitles",
        "Send the title’s IMDb ID, episode, language and release tags to TheSubtitleDB. No key needed.",
        now.subtitleAddon,
        (subtitleAddon) => save({ subtitleAddon }),
      ),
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
        "Skip recaps",
        "Where Kunai knows when they start and end",
        now.skipRecap,
        (skipRecap) => save({ skipRecap }),
      ),
      toggle(
        "Skip credits",
        "Where Kunai knows when they start and end",
        now.skipCredits,
        (skipCredits) => save({ skipCredits }),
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
      h("h2", {}, "Sources"),
      h("button", { class: "quiet", type: "button", click: openSources }, "Manage sources"),
      ...backupSection(signal),
      ...syncSection(signal),
      h("h2", {}, "History"),
      clearButton,
      said,
      ...(updateSection(signal) ?? []),
      h(
        "p",
        { class: "small dim" },
        inside
          ? "Your list, history and settings stay on this iPhone."
          : app
            ? "Your list, history and settings stay on this phone."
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
 * @param {{
 *   minutes: number,
 *   stopAfterCurrent: boolean,
 *   hasEpisodes: boolean,
 *   setMinutes: (minutes: number) => void,
 *   setStopAfterCurrent: (on: boolean) => void,
 * }} [sleep]
 */
export function playbackChoices(play, video, played, pick, swap, sleep) {
  const sound = soundtrack(video);
  const picture = quality(video);
  return h(
    "div",
    { class: "choices" },
    subtitleMenu(video),
    picture.levels.length > 1
      ? choice(
          "Quality",
          String(picture.selected),
          [
            ["-1", "Auto"],
            ...picture.levels.map(
              ({ index, label }) => /** @type {const} */ ([String(index), label]),
            ),
          ],
          (value) => picture.choose(Number(value)),
        )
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
    sleep
      ? choice("Sleep timer", String(sleep.minutes), SLEEP_OPTIONS, (value) => {
          sleep.setMinutes(Number(value));
        })
      : null,
    sleep?.hasEpisodes
      ? (() => {
          const box = h("input", {
            type: "checkbox",
            role: "switch",
            checked: sleep.stopAfterCurrent,
          });
          box.addEventListener("change", () => sleep.setStopAfterCurrent(box.checked));
          return h(
            "label",
            { class: "choice" },
            h(
              "span",
              {},
              "Stop after this episode",
              h("small", { class: "dim" }, "Skip autoplay when it ends"),
            ),
            box,
          );
        })()
      : null,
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

let offeredAutomatic = false;

/** @param {HTMLVideoElement} video */
function subtitleMenu(video) {
  const menu = subtitleMenus.get(video);
  const picker = h("div");
  const status = h("p", { class: "small dim", role: "status" });
  const button = h("button", { class: "quiet find-subtitles", type: "button" }, "Find subtitles");
  const refresh = () => {
    const tracks = [...video.textTracks];
    const options = tracks.flatMap(({ kind, label, language }, index) =>
      kind === "metadata" || kind === "chapters"
        ? []
        : [/** @type {const} */ ([String(index), label || language || "In the video"])],
    );
    const selected = tracks.findIndex((track) => track.mode === "showing");
    picker.replaceChildren(
      ...(options.length
        ? [
            choice("Subtitles", String(selected), [["-1", "Off"], ...options], (value) => {
              menu?.pick(Number(value));
              status.textContent = "";
            }),
          ]
        : []),
    );
  };
  if (menu) menu.refresh = refresh;
  refresh();
  let language = "";
  const languageRow = choice(
    "Subtitle language",
    "",
    [
      ["", "Choose a language"],
      ...LANGUAGES.map((code) => /** @type {const} */ ([code, languageName(code)])),
    ],
    async (code) => {
      language = code;
      if (code) await find();
    },
  );
  languageRow.hidden = true;
  const offer = h("div", { class: "subtitle-offer" });
  async function find() {
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = "Looking for subtitles…";
    try {
      const result = await menu?.search(language);
      if (!result || !button.isConnected) return;
      status.textContent = result.message;
      if (result.needsLanguage) {
        languageRow.hidden = false;
        languageRow.querySelector("select")?.focus();
      }
      if (result.offerAutomatic && !offeredAutomatic) {
        offeredAutomatic = true;
        offerAutomaticSearch(offer, status);
      }
    } finally {
      button.disabled = false;
    }
  }
  button.addEventListener("click", () => void find());
  return h("div", { class: "subtitle-menu" }, picker, languageRow, button, status, offer);
}

/** @param {HTMLElement} offer @param {HTMLElement} status */
function offerAutomaticSearch(offer, status) {
  const decline = h(
    "button",
    { class: "quiet", type: "button", click: () => offer.remove() },
    "Not now",
  );
  const accept = h("button", { class: "go", type: "button" }, "Always search");
  accept.addEventListener("click", async () => {
    accept.disabled = decline.disabled = true;
    const saved = await ask("/api/settings", { subtitleAddon: true }).catch(() => null);
    if (saved?.subtitleAddon === true) {
      status.textContent = "Automatic subtitle search is on.";
      offer.remove();
    } else {
      status.textContent = "Couldn’t save this setting. Try again.";
      accept.disabled = decline.disabled = false;
    }
  });
  offer.append(
    h(
      "p",
      { class: "small" },
      "Always look for missing subtitles? Kunai will send the title’s IMDb ID, episode, language and release tags to TheSubtitleDB.",
    ),
    h("div", { class: "actions" }, decline, accept),
  );
}
