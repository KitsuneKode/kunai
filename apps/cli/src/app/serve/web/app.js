/**
 * The phone page. Served as it is written, so it stays plain JavaScript; the
 * types come from `phone-types.ts` and `web/tsconfig.json` checks them.
 *
 * @import { PhoneApp, PhoneCard, PhoneEpisode, PhoneEpisodeRef, PhoneError, PhoneHome, PhoneLane, PhoneNowPlaying, PhonePlay, PhoneProgress, PhoneSearch, PhoneTitle } from "../phone-types"
 * @typedef {{ view: "home" | "title", key?: string, query?: string }} Place
 */

import { clock, code, episodeButton, h, message, meter, need, picture, Refused } from "./parts.js";
import { canHelp, playInPieces } from "./stream.js";

const REPORT_EVERY_MS = 10_000;
const START_LIMIT_MS = 30_000;
const NEXT_IN_SECONDS = 8;
const MAX_VERSIONS = 4;

const view = need("view", HTMLElement);
const player = need("player", HTMLElement);
const video = need("video", HTMLVideoElement);
const cover = need("cover", HTMLElement);
const playing = need("playing", HTMLElement);
/** The Android app around this page. A browser has none. */
const app = /** @type {{ KunaiApp?: PhoneApp }} */ (window).KunaiApp;

/**
 * @param {string} path
 * @param {object} [body]
 * @param {AbortSignal} [signal]
 */
async function ask(path, body, signal) {
  let answer;
  try {
    answer = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: body ? { "content-type": "application/json" } : {},
      body: body && JSON.stringify(body),
      signal: signal ?? null,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Refused({
      error:
        "Kunai did not answer. Check that it is still running and that you are on the same Wi-Fi.",
    });
  }
  const value = await answer
    .json()
    .catch(() => ({ error: "Kunai sent something this page could not read." }));
  if (answer.ok) return value;
  if (value.pair) showPairing();
  throw new Refused(value);
}

/** Titles seen so far, so the player can name what it is still looking for. @type {Map<string, string>} */
const names = new Map();

const KINDS = { anime: "Anime", series: "Series", film: "Film" };

/**
 * @param {PhoneCard} card
 * @param {boolean} [resume]
 */
function cardButton(card, resume = false) {
  names.set(card.key, card.title);
  return h(
    "button",
    {
      class: "card",
      type: "button",
      click: () =>
        resume ? void start(card.key, card.episode) : go({ view: "title", key: card.key }),
    },
    h("span", { class: "poster" }, card.title, picture(card.poster), meter(card.progress)),
    h("strong", {}, card.title),
    h(
      "small",
      {},
      card.detail ?? h("span", { class: card.kind }, KINDS[card.kind]),
      !card.detail && card.year ? ` ${card.year}` : null,
    ),
  );
}

/* Where the page is. The address keeps it, so Back and a reload both work. */

/** @type {AbortController} */
let loading = new AbortController();
/** @type {PhoneLane} */
let lane = localStorage.getItem("kunai-lane") === "anime" ? "anime" : "screen";
/** @type {Map<string, number>} */
const scrolled = new Map();

/** @returns {Place} */
function here() {
  const query = new URLSearchParams(location.search);
  const key = query.get("title");
  return key ? { view: "title", key } : { view: "home", query: query.get("q") ?? "" };
}

/** @param {Place} place */
function go(place) {
  scrolled.set(location.search, scrollY);
  const query = new URLSearchParams();
  if (place.key) query.set("title", place.key);
  if (place.query) query.set("q", place.query);
  history.pushState(null, "", query.size > 0 ? `/?${query}` : "/");
  void show();
}

async function show() {
  loading.abort();
  loading = new AbortController();
  const { signal } = loading;
  const place = here();
  try {
    if (place.view === "title" && place.key) await showTitle(place.key, signal);
    else await showHome(place.query ?? "", signal);
    if (signal.aborted) return;
    scrollTo(0, scrolled.get(location.search) ?? 0);
    app?.ready();
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof Refused && error.answer.pair) return;
    view.append(problem(message(error), () => void show()));
  }
}

/**
 * @param {string} words
 * @param {() => void} again
 */
function problem(words, again) {
  for (const old of view.querySelectorAll(".note")) old.remove();
  return h(
    "div",
    { class: "note", role: "alert" },
    h("p", {}, words),
    h("button", { class: "quiet", type: "button", click: again }, "Try again"),
  );
}

/** @param {string} words */
const waiting = (words) => h("div", { class: "note dim", role: "status" }, words);

/* Home and search */

/** @param {string} query */
function searchBar(query) {
  const input = h("input", {
    type: "search",
    name: "q",
    value: query,
    placeholder: "Search",
    "aria-label": "Search",
    enterkeyhint: "search",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
  });
  /** @param {PhoneLane} name @param {string} label */
  const choice = (name, label) =>
    h(
      "button",
      {
        type: "button",
        "aria-pressed": String(lane === name),
        click: () => {
          lane = name;
          localStorage.setItem("kunai-lane", name);
          if (input.value.trim() !== query) return go({ view: "home", query: input.value.trim() });
          void show();
        },
      },
      label,
    );
  return h(
    "header",
    { class: "bar" },
    h(
      "form",
      {
        role: "search",
        submit: (event) => {
          event.preventDefault();
          input.blur();
          go({ view: "home", query: input.value.trim() });
        },
      },
      input,
    ),
    query
      ? h("div", { class: "lanes" }, choice("screen", "Films and series"), choice("anime", "Anime"))
      : null,
  );
}

/**
 * @param {string} query
 * @param {AbortSignal} signal
 */
async function showHome(query, signal) {
  document.title = query ? `${query} | Kunai` : "Kunai";
  view.replaceChildren(searchBar(query), waiting(query ? "Searching" : "Loading"));
  const bar = view.firstElementChild ?? "";
  if (query) {
    const parameters = new URLSearchParams({ q: query, lane });
    /** @type {PhoneSearch} */
    const found = await ask(`/api/search?${parameters}`, undefined, signal);
    if (signal.aborted) return;
    if (found.cards.length > 0) {
      view.replaceChildren(
        bar,
        h("div", { class: "grid" }, ...found.cards.map((card) => cardButton(card))),
      );
      return;
    }
    const other = lane === "anime" ? "Films and series" : "Anime";
    view.replaceChildren(
      bar,
      h(
        "div",
        { class: "note" },
        h(
          "p",
          {},
          found.failed
            ? "Search is not answering right now. Try again in a minute."
            : `Nothing found for ${query}. Check the spelling, or look in ${other}.`,
        ),
      ),
    );
    return;
  }
  /** @type {PhoneHome} */
  const home = await ask("/api/home", undefined, signal);
  if (signal.aborted) return;
  view.replaceChildren(
    bar,
    ...home.rows.map(({ label, cards }) =>
      h(
        "section",
        { class: "row" },
        h("h2", {}, label),
        h(
          "div",
          { class: "strip" },
          ...cards.map((card) => cardButton(card, card.detail !== undefined)),
        ),
      ),
    ),
    ...(home.rows.length === 0
      ? [
          h(
            "div",
            { class: "note" },
            h("p", {}, "Search for a film, a series or an anime to start."),
          ),
        ]
      : []),
  );
}

/* One title */

/**
 * @param {string} key
 * @param {AbortSignal} signal
 */
async function showTitle(key, signal) {
  const back = h(
    "button",
    {
      class: "back",
      type: "button",
      click: () => (history.length > 1 ? history.back() : go({ view: "home" })),
    },
    "Back",
  );
  view.replaceChildren(back, waiting("Loading"));
  /** @type {PhoneTitle} */
  const title = await ask(`/api/title?${new URLSearchParams({ key })}`, undefined, signal);
  if (signal.aborted) return;
  const { card, next, seasons } = title;
  document.title = `${card.title} | Kunai`;
  names.set(key, card.title);
  const series = seasons.length > 0;
  const resuming = next.resumeSeconds > 0;
  const label = series
    ? `${resuming ? "Continue" : "Play"} ${code(next)}`
    : resuming
      ? `Continue from ${clock(next.resumeSeconds)}`
      : "Play";
  const overview = title.overview
    ? h(
        "p",
        { class: "clamp dim", click: () => overview?.classList.toggle("clamp") },
        title.overview,
      )
    : null;
  view.replaceChildren(
    back,
    title.backdrop ? h("div", { class: "backdrop" }, picture(title.backdrop, true)) : "",
    h(
      "div",
      { class: "title" },
      h("h1", {}, card.title),
      h(
        "p",
        { class: "small dim" },
        h("span", { class: card.kind }, KINDS[card.kind]),
        ...[...title.facts, ...title.genres.slice(0, 3)].map((fact) => `, ${fact}`),
      ),
      h(
        "button",
        { class: "go", type: "button", click: () => void start(key, series ? next : undefined) },
        label,
      ),
      resuming &&
        h(
          "button",
          {
            class: "quiet",
            type: "button",
            click: () => void start(key, series ? next : undefined, 0),
          },
          "Play from the start",
        ),
      overview,
    ),
  );
  if (series) await showEpisodes(key, title, signal);
}

/**
 * @param {string} key
 * @param {PhoneTitle} title
 * @param {AbortSignal} signal
 */
async function showEpisodes(key, { seasons, next }, signal) {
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
    list.replaceChildren(waiting("Loading episodes"));
    try {
      const parameters = new URLSearchParams({ key, season: String(season) });
      /** @type {{ episodes: PhoneEpisode[] }} */
      const { episodes } = await ask(`/api/episodes?${parameters}`, undefined, signal);
      if (stale()) return;
      list.replaceChildren(
        ...(episodes.length > 0
          ? episodes.map((episode) => episodeButton(episode, () => void start(key, episode)))
          : [waiting("No episodes listed yet.")]),
      );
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
  view.append(picker, list);
  await load(seasons.includes(next.season) ? next.season : (seasons[0] ?? 1));
}

/* Playing */

/** @type {{ key: string, ref: PhoneEpisodeRef | undefined, play: PhonePlay | null, versions: number, reported: number, begun: boolean, unsupported: boolean, pieces: boolean, work: AbortController } | null} */
let now = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let startLimit;
/** @type {ReturnType<typeof setInterval> | undefined} */
let countdown;
/** Lets go of a stream the page itself puts together. */
let letGo = () => {};
let reports = 0;

const NEEDS_ANOTHER_BROWSER =
  "This browser cannot play the kind of stream Kunai found. Use a current version of it, or of Chrome, Firefox or Safari.";
const OPENS_HLS = video.canPlayType("application/vnd.apple.mpegurl") !== "";

/**
 * @param {string} key
 * @param {PhoneEpisodeRef} [ref]
 * @param {number} [from]
 */
async function start(key, ref, from) {
  report("stopped");
  // Inside the tap: iPhones only let a video start later if it was touched now.
  video.load();
  now?.work.abort();
  clearInterval(countdown);
  if (player.hidden) history.pushState({ player: true }, "");
  player.hidden = false;
  document.body.style.overflow = "hidden";
  now = {
    key,
    ref,
    play: null,
    versions: 0,
    reported: 0,
    begun: false,
    unsupported: false,
    pieces: false,
    work: new AbortController(),
  };
  await find(from);
}

/**
 * Asks Kunai for a stream, and again for another when this browser cannot play it.
 *
 * @param {number} [from]
 */
async function find(from) {
  const mine = now;
  if (!mine) return;
  // Asking twice in a row leaves only the newer question open.
  mine.work.abort();
  const work = new AbortController();
  mine.work = work;
  const { key, ref } = mine;
  const failed = mine.play?.session;
  mine.versions += 1;
  cover.textContent = failed
    ? "That version did not play here. Trying another."
    : "Finding a source";
  drawPlaying();
  try {
    /** @type {PhonePlay} */
    const play = await ask(
      "/api/play",
      { key, season: ref?.season, episode: ref?.episode, start: from, failed },
      work.signal,
    );
    if (now !== mine || work.signal.aborted) return;
    mine.play = play;
    mine.begun = false;
    mine.pieces = false;
    if (play.kind === "hls" && !OPENS_HLS && !canHelp()) {
      // Another source may have a plain file.
      mine.unsupported = true;
      return another();
    }
    cover.textContent = "Starting";
    open(play);
    drawPlaying();
  } catch (error) {
    if (now !== mine || work.signal.aborted) return;
    fail(mine.unsupported ? NEEDS_ANOTHER_BROWSER : message(error));
  }
}

/** @param {PhonePlay} play */
function open(play) {
  letGo();
  video.replaceChildren(
    ...play.subtitles.map(({ src, label, language }) =>
      h("track", { kind: "subtitles", src, label, srclang: language }),
    ),
  );
  if (play.kind === "hls" && !OPENS_HLS) void openInPieces(play);
  else video.src = play.media;
  video.addEventListener(
    "loadedmetadata",
    () => {
      // The video before this one may have been closed while it was still loading.
      if (now?.play !== play) return;
      if (play.start > 0) video.currentTime = play.start;
      const first = video.textTracks[0];
      if (first && play.showSubtitles) first.mode = "showing";
    },
    { once: true },
  );
  clearTimeout(startLimit);
  startLimit = setTimeout(another, START_LIMIT_MS);
  roll(play);
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: play.detail ? `${play.title}, ${play.detail}` : play.title,
      artist: "Kunai",
      artwork: play.poster ? [{ src: play.poster }] : [],
    });
  }
}

/** @param {PhonePlay} play */
function roll(play) {
  // A browser that wants another tap leaves its own Play button on the picture.
  video.play().catch((error) => {
    if (now?.play !== play) return;
    const wantsTap = error instanceof DOMException && error.name === "NotAllowedError";
    if (wantsTap) clearTimeout(startLimit);
    if (wantsTap || video.readyState > 0) cover.textContent = "";
  });
}

/** @param {PhonePlay} play */
async function openInPieces(play) {
  if (!now) return;
  now.pieces = true;
  letGo();
  clearTimeout(startLimit);
  startLimit = setTimeout(another, START_LIMIT_MS);
  try {
    const release = await playInPieces(video, play.media, play.start, broke);
    if (now?.play !== play) return release();
    letGo = release;
    roll(play);
  } catch {
    if (now?.play === play) another();
  }
}

function another() {
  if (!now?.play || now.begun) return;
  clearTimeout(startLimit);
  // Web views on older Android say they open HLS, then stop at one cut into MP4 pieces.
  if (now.play.kind === "hls" && !now.pieces && canHelp()) return void openInPieces(now.play);
  if (now.versions >= MAX_VERSIONS)
    return fail(
      now.unsupported
        ? NEEDS_ANOTHER_BROWSER
        : "None of the versions Kunai found plays in this browser. Try again later, or play it in Kunai.",
    );
  void find(now.play.start);
}

/** @param {string} words */
function fail(words) {
  clearTimeout(startLimit);
  app?.closed();
  letGo();
  video.removeAttribute("src");
  video.replaceChildren();
  video.load();
  cover.textContent = "";
  drawPlaying(words);
}

/** @param {string} [trouble] */
function drawPlaying(trouble) {
  if (!now) return;
  const { key, ref, play } = now;
  playing.replaceChildren(
    h(
      "div",
      {},
      play && h("h2", {}, play.title),
      play &&
        h(
          "p",
          { class: "small dim" },
          [play.detail, `from ${play.source}`].filter(Boolean).join(", "),
        ),
    ),
    trouble ? h("p", { class: "bad", role: "alert" }, trouble) : "",
    h(
      "div",
      { class: "actions" },
      trouble &&
        h(
          "button",
          { class: "go", type: "button", click: () => void start(key, ref) },
          "Try again",
        ),
      play &&
        !trouble &&
        h("button", { class: "quiet", type: "button", click: swap }, "Try another version"),
      h("button", { class: "quiet", type: "button", click: () => history.back() }, "Close"),
    ),
  );
}

function broke() {
  if (!now?.play) return;
  if (!now.begun) return another();
  // It played and then broke: the same episode from here, from another version.
  swap();
}

/** Someone watching a bad copy asks for a different one and keeps their place. */
function swap() {
  if (!now?.play) return;
  const at = video.currentTime;
  report("stopped");
  video.pause();
  now.versions = 0;
  void find(at);
}

function close() {
  report("stopped");
  app?.closed();
  now?.work.abort();
  now = null;
  clearTimeout(startLimit);
  clearInterval(countdown);
  player.hidden = true;
  document.body.style.overflow = "";
  cover.textContent = "";
  letGo();
  video.removeAttribute("src");
  video.replaceChildren();
  video.load();
}

/**
 * @param {PhoneProgress["state"]} state
 * @returns {Promise<{ finished: boolean }> | undefined}
 */
function report(state) {
  if (!now?.play || !now.begun) return undefined;
  now.reported = Date.now();
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  /** @type {PhoneProgress} */
  const body = {
    session: now.play.session,
    position: video.currentTime,
    duration,
    state,
    order: (reports += 1),
  };
  if (state === "stopped") {
    now.begun = false;
    // Survives the page closing, which a normal request does not.
    navigator.sendBeacon("/api/progress", JSON.stringify(body));
    return undefined;
  }
  return ask("/api/progress", body).catch(() => ({ finished: false }));
}

/** Keeps the app's lock screen controls and small window in step with the video. */
function tellApp() {
  if (!app || !now?.play || !now.begun) return;
  const { title, detail, poster } = now.play;
  /** @type {PhoneNowPlaying} */
  const state = {
    title,
    detail,
    poster,
    paused: video.paused,
    position: video.currentTime,
    duration: Number.isFinite(video.duration) ? video.duration : 0,
    width: video.videoWidth,
    height: video.videoHeight,
  };
  app.playing(JSON.stringify(state));
}

async function offerNext() {
  const mine = now;
  const ended = report("ended");
  if (!mine?.ref || !ended) return;
  mine.begun = false;
  await ended;
  /** @type {PhoneTitle | null} */
  const title = await ask(`/api/title?${new URLSearchParams({ key: mine.key })}`).catch(() => null);
  if (!title || now !== mine || mine.begun || code(title.next) === code(mine.ref)) return;
  const { next } = title;
  let left = NEXT_IN_SECONDS;
  const button = h("button", {
    class: "go",
    type: "button",
    click: () => void start(mine.key, next),
  });
  const label = () => {
    button.textContent = mine.play?.autoNext
      ? `Play ${code(next)} (${left})`
      : `Play ${code(next)}`;
  };
  label();
  playing.prepend(button);
  if (!mine.play?.autoNext) return;
  countdown = setInterval(() => {
    left -= 1;
    label();
    if (left > 0) return;
    clearInterval(countdown);
    void start(mine.key, next);
  }, 1_000);
}

video.addEventListener("playing", () => {
  if (!now?.play) return;
  if (countdown) {
    // They went back into the episode that had ended, so the next one waits.
    clearInterval(countdown);
    countdown = undefined;
    drawPlaying();
  }
  now.begun = true;
  clearTimeout(startLimit);
  cover.textContent = "";
  void report("playing");
});
video.addEventListener("timeupdate", () => {
  if (now?.begun && !video.paused && Date.now() - now.reported >= REPORT_EVERY_MS)
    void report("playing");
});
video.addEventListener("pause", () => {
  if (!video.ended) void report("paused");
});
video.addEventListener("seeked", () => void report("seeked"));
video.addEventListener("ended", () => void offerNext());
video.addEventListener("error", () => {
  // Pieces that will not play are first mended by the part that puts them together.
  if (video.getAttribute("src") && !now?.pieces) broke();
});

for (const change of ["playing", "pause", "seeked"]) video.addEventListener(change, tellApp);

addEventListener("pagehide", () => report("stopped"));
addEventListener("popstate", () => {
  const wasPlaying = !player.hidden;
  if (wasPlaying) close();
  void show();
});

/* Connecting */

/** @param {string} [words] */
function showPairing(words) {
  loading.abort();
  if (!player.hidden) close();
  const input = h("input", {
    name: "code",
    inputmode: "numeric",
    autocomplete: "one-time-code",
    maxlength: "7",
    required: true,
    "aria-describedby": "said",
  });
  const said = h("p", { id: "said", class: "bad", role: "alert" }, words ?? "");
  view.replaceChildren(
    h(
      "div",
      { class: "pair" },
      h("h1", {}, "Connect to Kunai"),
      h("p", { class: "dim" }, "The code is on the computer running Kunai."),
      h(
        "form",
        {
          submit: (event) => {
            event.preventDefault();
            void pair({ code: input.value }, said);
          },
        },
        h("label", {}, "Code", input),
        h("button", { class: "go", type: "submit" }, "Connect"),
      ),
      said,
    ),
  );
}

/**
 * @param {{ code?: string, secret?: string }} attempt
 * @param {HTMLElement} [said]
 */
async function pair(attempt, said) {
  const answer = await fetch("/api/pair", { method: "POST", body: JSON.stringify(attempt) }).catch(
    () => null,
  );
  if (answer?.ok) return show();
  /** @type {PhoneError} */
  const refused = (await answer?.json().catch(() => null)) ?? {
    error: "Kunai did not answer. Check that it is still running.",
  };
  if (said) said.textContent = refused.error;
  else showPairing(refused.error);
}

const secret = location.hash.slice(1);
// Out of the address bar at once, so it is not shared or saved with a bookmark.
if (secret) history.replaceState(null, "", location.pathname + location.search);
void (secret ? pair({ secret }) : show());
