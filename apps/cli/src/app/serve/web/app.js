/**
 * The phone page. Served as it is written, so it stays plain JavaScript; the
 * types come from `phone-types.ts` and `web/tsconfig.json` checks them.
 *
 * @import { PhoneCard, PhoneEpisode, PhoneEpisodeRef, PhoneError, PhoneHome, PhoneLane, PhonePlay, PhoneProgress, PhoneSearch, PhoneTitle } from "../phone-types"
 * @typedef {{ view: "home" | "title", key?: string, query?: string }} Place
 */

const REPORT_EVERY_MS = 10_000;
const START_LIMIT_MS = 30_000;
const NEXT_IN_SECONDS = 8;
const MAX_VERSIONS = 4;

/**
 * @template {Element} T
 * @param {string} id
 * @param {new () => T} type
 */
function need(id, type) {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`The page has no ${id}`);
  return found;
}

const view = need("view", HTMLElement);
const player = need("player", HTMLElement);
const video = need("video", HTMLVideoElement);
const cover = need("cover", HTMLElement);
const playing = need("playing", HTMLElement);

/**
 * One element. Text only ever becomes text, so a title cannot be markup.
 *
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Record<string, string | boolean | EventListener | undefined>} [props]
 * @param {(Node | string | undefined | null | false)[]} children
 */
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === "function") node.addEventListener(name, value);
    else if (value === true) node.setAttribute(name, "");
    else if (typeof value === "string") node.setAttribute(name, value);
  }
  node.append(
    ...children.filter((child) => child !== undefined && child !== null && child !== false),
  );
  return node;
}

class Refused extends Error {
  /** @param {PhoneError} answer */
  constructor(answer) {
    super(answer.error);
    this.answer = answer;
  }
}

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

/** @param {unknown} error */
const message = (error) =>
  error instanceof Error ? error.message : "That did not work. Try again.";

/** @param {PhoneEpisodeRef} ref */
const code = ({ season, episode }) => `S${season} E${episode}`;

/** Titles seen so far, so the player can name what it is still looking for. @type {Map<string, string>} */
const names = new Map();

const KINDS = { anime: "Anime", series: "Series", film: "Film" };

/** @param {number | undefined} value */
function meter(value) {
  if (!value) return null;
  const fill = h("i");
  fill.style.width = `${Math.round(value * 100)}%`;
  return h("span", { class: "meter" }, fill);
}

/**
 * @param {string | undefined} src
 * @param {boolean} [soon]
 */
function picture(src, soon = false) {
  if (!src) return null;
  const image = h("img", { src, alt: "", loading: soon ? "eager" : "lazy", decoding: "async" });
  image.addEventListener("error", () => image.remove());
  return image;
}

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
    if (!signal.aborted) scrollTo(0, scrolled.get(location.search) ?? 0);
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
  /** @param {number} season */
  const load = async (season) => {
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
      if (signal.aborted) return;
      list.replaceChildren(
        ...(episodes.length > 0
          ? episodes.map((episode) => episodeButton(key, episode))
          : [waiting("No episodes listed yet.")]),
      );
    } catch (error) {
      if (!signal.aborted) list.replaceChildren(problem(message(error), () => void load(season)));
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

/**
 * @param {string} key
 * @param {PhoneEpisode} episode
 */
function episodeButton(key, episode) {
  const facts = [
    episode.finished ? "Watched" : undefined,
    episode.minutes ? `${episode.minutes} min` : undefined,
  ].filter((fact) => fact !== undefined);
  return h(
    "button",
    { class: "episode", type: "button", click: () => void start(key, episode) },
    h(
      "span",
      { class: "still" },
      String(episode.episode),
      picture(episode.still),
      meter(episode.progress),
    ),
    h(
      "span",
      {},
      h("strong", {}, `${episode.episode}. ${episode.name}`),
      facts.length > 0 && h("small", { class: "dim small" }, facts.join(", ")),
    ),
  );
}

/** @param {number} seconds */
function clock(seconds) {
  const whole = Math.floor(seconds);
  const parts = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  const shown = parts[0] ? parts : parts.slice(1);
  return shown
    .map((part, index) => (index === 0 ? String(part) : String(part).padStart(2, "0")))
    .join(":");
}

/* Playing */

/** @type {{ key: string, ref: PhoneEpisodeRef | undefined, play: PhonePlay | null, versions: number, reported: number, begun: boolean, work: AbortController } | null} */
let now = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let startLimit;
/** @type {ReturnType<typeof setInterval> | undefined} */
let countdown;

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
  const { key, ref, work } = mine;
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
    if (now !== mine) return;
    if (play.kind === "hls" && !video.canPlayType("application/vnd.apple.mpegurl"))
      throw new Refused({
        error:
          "This browser cannot play this kind of stream. Use Safari, or a current Chrome or Edge.",
      });
    mine.play = play;
    mine.begun = false;
    cover.textContent = "Starting";
    open(play);
    drawPlaying();
  } catch (error) {
    if (now !== mine || work.signal.aborted) return;
    fail(message(error));
  }
}

/** @param {PhonePlay} play */
function open(play) {
  video.replaceChildren(
    ...play.subtitles.map(({ src, label, language }) =>
      h("track", { kind: "subtitles", src, label, srclang: language }),
    ),
  );
  video.src = play.media;
  video.addEventListener(
    "loadedmetadata",
    () => {
      if (play.start > 0) video.currentTime = play.start;
      const first = video.textTracks[0];
      if (first && play.showSubtitles) first.mode = "showing";
    },
    { once: true },
  );
  clearTimeout(startLimit);
  startLimit = setTimeout(another, START_LIMIT_MS);
  // A browser that wants another tap leaves its own Play button on the picture.
  video.play().catch(() => {
    if (video.readyState > 0) cover.textContent = "";
  });
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: play.detail ? `${play.title}, ${play.detail}` : play.title,
      artist: "Kunai",
      artwork: play.poster ? [{ src: play.poster }] : [],
    });
  }
}

function another() {
  if (!now?.play || now.begun) return;
  clearTimeout(startLimit);
  if (now.versions >= MAX_VERSIONS)
    return fail(
      "None of the versions Kunai found plays in this browser. Try again later, or play it in Kunai.",
    );
  void find(now.play.start);
}

/** @param {string} words */
function fail(words) {
  clearTimeout(startLimit);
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
  now?.work.abort();
  now = null;
  clearTimeout(startLimit);
  clearInterval(countdown);
  player.hidden = true;
  document.body.style.overflow = "";
  cover.textContent = "";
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
  const body = { session: now.play.session, position: video.currentTime, duration, state };
  if (state === "stopped") {
    now.begun = false;
    // Survives the page closing, which a normal request does not.
    navigator.sendBeacon("/api/progress", JSON.stringify(body));
    return undefined;
  }
  return ask("/api/progress", body).catch(() => ({ finished: false }));
}

async function offerNext() {
  const mine = now;
  const ended = report("ended");
  if (!mine?.ref || !ended) return;
  mine.begun = false;
  await ended;
  /** @type {PhoneTitle | null} */
  const title = await ask(`/api/title?${new URLSearchParams({ key: mine.key })}`).catch(() => null);
  if (!title || now !== mine || code(title.next) === code(mine.ref)) return;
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
  if (!now?.play || !video.getAttribute("src")) return;
  if (!now.begun) return another();
  // It played and then broke: the same episode from here, from another version.
  swap();
});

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
