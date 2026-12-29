/**
 * What the phone page shows while something is on its way, and when it did not come.
 *
 * @import { PhoneAsked, PhoneAround, PhoneAudio, PhoneEpisodeRef, PhoneElsewhere, PhonePlay } from "../phone-types"
 */

import { dismiss } from "./layers.js";
import { code, h, icon, keepFocus, picture } from "./parts.js";
import { app, art, ask, cards, report, took } from "./talk.js";

const bone = (/** @type {string} */ name) => h("span", { class: `bone ${name}` });

/** @param {number} count */
const times = (count) => Array.from({ length: count }, (_, index) => index);

/** Said to a screen reader; everyone else sees the shapes. @param {string} words */
const said = (words) => h("p", { class: "unseen", role: "status" }, words);

const cardBones = () =>
  h("div", { class: "card" }, bone("poster"), bone("line"), bone("line short"));

export const homeBones = () =>
  h(
    "div",
    { class: "bones" },
    said("Loading"),
    bone("lead"),
    ...times(2).map(() =>
      h(
        "div",
        { class: "row" },
        bone("line label"),
        h("div", { class: "strip" }, ...times(4).map(cardBones)),
      ),
    ),
  );

export const searchBones = () =>
  h(
    "div",
    { class: "bones" },
    said("Searching"),
    h("div", { class: "grid" }, ...times(9).map(cardBones)),
  );

export const titleBones = () =>
  h("div", { class: "bones title" }, said("Loading"), ...["line", "line", "line short"].map(bone));

/**
 * Adds plain visible words above a skeleton if a slow network keeps it on screen
 * for more than a few seconds, so loading never looks like stuck grey bars.
 *
 * @param {HTMLElement} host
 * @param {string} words
 * @param {AbortSignal} signal
 * @param {number} [afterMs]
 */
export function showSlowWords(host, words, signal, afterMs = 3_000) {
  const note = h("p", { class: "small dim slow-note", role: "status", hidden: true }, words);
  host.prepend(note);
  const timer = setTimeout(() => {
    if (!signal.aborted && note.isConnected) note.hidden = false;
  }, afterMs);
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  return () => clearTimeout(timer);
}

export const episodeBones = () =>
  h(
    "div",
    { class: "bones" },
    said("Loading episodes"),
    ...times(5).map(() =>
      h(
        "div",
        { class: "episode" },
        bone("still"),
        h("span", {}, bone("line"), bone("line short")),
      ),
    ),
  );

export const calendarBones = () =>
  h(
    "div",
    { class: "bones" },
    said("Loading calendar"),
    h(
      "ul",
      { class: "calendar-list" },
      ...times(6).map(() =>
        h(
          "li",
          { class: "calendar-row" },
          bone("calendar-poster"),
          h("span", { class: "calendar-copy" }, bone("line"), bone("line short")),
        ),
      ),
    ),
  );

/**
 * Something that did not load, and what to do about it.
 *
 * @param {string} words
 * @param {() => void} act
 * @param {string} [label]
 */
export const problem = (words, act, label = "Try again") =>
  h(
    "div",
    { class: "note", role: "alert" },
    h("p", {}, words),
    h("button", { class: "quiet", type: "button", click: act }, label),
  );

/** The same, small, above things that are still there to use. @param {string} words @param {() => void} again */
export const notice = (words, again) =>
  h(
    "div",
    { class: "notice", role: "status" },
    h("p", {}, words),
    h("button", { type: "button", click: again }, "Try again"),
  );

const SAID = {
  asking: "Asking",
  nothing: "No stream",
  unreachable: "Can't reach it",
  blocked: "Access denied",
  busy: "Rate limited",
  audio: "Requested audio unavailable",
  timeout: "Timed out",
  unplayable: "Stream did not open",
  found: "Found it",
};

/** @param {readonly PhoneAsked[]} sources */
export const askedList = (sources) =>
  h(
    "ul",
    { class: "asked" },
    ...sources.map(({ source, state }) =>
      h(
        "li",
        { class: state },
        state === "asking"
          ? h("i", { class: "spin small-spin" })
          : icon(state === "found" ? "done" : "none"),
        h("span", {}, source),
        h("small", {}, SAID[state]),
      ),
    ),
  );

/** For when a title does not play: the text holds what was tried, and leaves the phone only by hand. */
export function reportButton() {
  const button = h("button", { class: "quiet", type: "button" }, "Copy report");
  button.addEventListener("click", async () => {
    const words = report();
    try {
      await navigator.clipboard.writeText(words);
      button.textContent = "Copied";
    } catch {
      // Some web views let no page near the clipboard. A person can still copy it.
      const text = h("textarea", { class: "report", readonly: true, "aria-label": "Report" });
      text.value = words;
      button.replaceWith(text);
      text.select();
    }
  });
  return button;
}

/**
 * The actions below the picture, including the ones available before it starts.
 * @param {HTMLElement} playing
 * @param {{key:string, ref?:PhoneEpisodeRef | undefined, play:PhonePlay|null, asked:Map<string,PhoneAsked>, near:PhoneAround, audio:PhoneAudio|undefined, outside:PhoneElsewhere|null}} now
 * @param {{start:(key:string,ref:PhoneEpisodeRef)=>void, retry:()=>void, playOutside:()=>void, options:()=>void, notes:(HTMLElement|string)[]}} actions
 * @param {string} [trouble]
 */
export function playbackPanel(
  playing,
  now,
  { start, retry, playOutside, options, notes },
  trouble,
) {
  const { key, ref, play, asked, near, audio, outside } = now;
  const { before, after } = near;
  const title = play?.title ?? cards.get(key)?.title ?? "";
  const from = outside ? new URL(outside.address).host : play?.source;
  const detail = [play?.detail || (ref && code(ref)) || cards.get(key)?.year, from];
  const list = (play || outside) && !trouble ? [] : [...asked.values()];
  // The Android app lends its page a bridge, which every frame in it could call.
  const pending = !play && !outside && !trouble;
  const mayLeave = !app && !key.startsWith("offline:") && (!play || Boolean(trouble)) && !outside;
  const expanded = playing.querySelector("details")?.open;
  playing.classList.toggle("recovery", Boolean(trouble));
  keepFocus(playing, () => {
    playing.replaceChildren(
      h(
        "div",
        { class: "now-title" },
        h(
          "div",
          {},
          h("h2", {}, title),
          h("p", { class: "small dim" }, detail.filter(Boolean).join(" · ")),
        ),
        play &&
          !trouble &&
          h(
            "button",
            {
              class: "step options-button",
              type: "button",
              "data-focus-key": "play:options",
              "aria-label": "Audio, subtitles and playback options",
              click: options,
            },
            icon("settings"),
          ),
      ),
      trouble ? h("p", { class: "bad", role: "alert" }, trouble) : "",
      h(
        "div",
        { class: "actions" },
        trouble &&
          h(
            "button",
            { class: "go", type: "button", "data-focus-key": "play:retry", click: retry },
            "Try again",
          ),
        mayLeave &&
          h(
            "button",
            {
              class: "quiet",
              type: "button",
              "data-focus-key": "play:outside",
              hidden: pending,
              "data-wait": pending,
              click: () => void playOutside(),
            },
            "Use the web player",
          ),
        outside &&
          h(
            "button",
            { class: "quiet", type: "button", "data-focus-key": "play:retry", click: retry },
            "Find a stream instead",
          ),
        !trouble &&
          before &&
          h(
            "button",
            {
              class: "quiet previous",
              type: "button",
              "aria-label": "Previous episode, " + code(before),
              "data-focus-key": "play:before",
              click: () => void start(key, before),
            },
            icon("before"),
          ),
        !trouble &&
          after &&
          h(
            "button",
            {
              class: "quiet next",
              type: "button",
              "data-focus-key": "play:after",
              click: () => void start(key, after),
            },
            icon("after"),
            "Next episode",
            h("span", {}, code(after)),
          ),

        !play &&
          h(
            "button",
            { class: "quiet", type: "button", "data-focus-key": "play:close", click: dismiss },
            outside || trouble ? "Close" : "Cancel",
          ),
      ),
      ...notes,
      play && !trouble && audio === "dub" && play.audio === "original"
        ? h("p", { class: "small" }, "No dub found here, so this is the original.")
        : "",
      pending || list.length > 0 || trouble
        ? h(
            "details",
            { open: expanded, hidden: pending && !list.length },
            h("summary", { "data-focus-key": "play:details" }, "Source details"),
            (pending || list.length > 0) && askedList(list),
            trouble && reportButton(),
          )
        : "",
      mayLeave || outside
        ? h(
            "p",
            { class: "small dim", hidden: pending, "data-wait": pending },
            "The web player uses vidora.ac and its own subtitle settings.",
          )
        : "",
      pending
        ? h(
            "p",
            { class: "small dim", role: "status", hidden: true, "data-wait": true },
            "Still looking for a playable stream…",
          )
        : "",
    );
  }, ["play:options", "play:close"]);
}

/** @param {HTMLElement} playing
 * @param {Map<string, PhoneAsked>} askedBySource
 * @param {AbortSignal} signal
 */
export function watchSources(playing, askedBySource, signal) {
  let finished = false;
  const LOOK_EVERY_MS = 600;
  const SLOW_AFTER_MS = 4_000;
  // A slow status endpoint must not suppress the fallback. Leave focused controls mounted.
  const slow = setTimeout(() => {
    if (signal.aborted || finished) return;
    for (const item of playing.querySelectorAll("[data-wait]")) item.removeAttribute("hidden");
  }, SLOW_AFTER_MS);
  const look = async () => {
    const found = await ask("/api/asked", undefined, signal).catch(() => null);
    if (signal.aborted || finished) return;
    /** @type {readonly PhoneAsked[]} */
    const asked = found?.asked ?? [];
    for (const one of asked) {
      if (askedBySource.get(one.source)?.state !== one.state) took(`${one.source}: ${one.state}`);
      askedBySource.set(one.source, one);
    }
    const details = playing.querySelector("details");
    if (details && askedBySource.size) {
      details.hidden = false;
      details.querySelector(".asked")?.replaceWith(askedList([...askedBySource.values()]));
    }
    looking = setTimeout(look, LOOK_EVERY_MS);
  };
  let looking = setTimeout(look, LOOK_EVERY_MS / 2);
  const stop = () => {
    finished = true;
    clearTimeout(slow);
    clearTimeout(looking);
  };
  signal.addEventListener("abort", stop, { once: true });
  return stop;
}

/**
 * @param {HTMLElement} screen
 * @param {HTMLElement} player
 * @param {HTMLElement} cover
 * @param {() => { key: string, play: object | null } | null} current
 */
export function videoCover(screen, player, cover, current) {
  /**
   * What stands in the picture's place until there is one.
   *
   * @param {string} words
   * @param {Node} [mark]
   */
  function show(words, mark = h("i", { class: "spin" })) {
    const now = current();
    screen.classList.add("covered-video");
    screen.classList.toggle("buffering", Boolean(now?.play || player.classList.contains("locked")));
    const image = now ? (art.get(now.key) ?? cards.get(now.key)?.poster) : undefined;
    // The same picture stays put while the words under it change.
    const old = cover.querySelector("img");
    const still = old && old.getAttribute("src") === image ? old : picture(image, true);
    cover.replaceChildren(...(still ? [still] : []), mark, h("p", {}, words));
  }

  function uncover() {
    screen.classList.remove("covered-video", "buffering");
    cover.replaceChildren();
  }

  return { show, uncover };
}
