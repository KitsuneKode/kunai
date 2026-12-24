/**
 * The home page terminal as plain rules: what each key does, and what follows.
 *
 * Nothing here knows about React, pictures or timers. The component sends keys
 * and the time that went by, and draws the state it gets back.
 */
import {
  type Episode,
  type Kind,
  KINDS,
  type Title,
  episodes,
  search,
  shelf,
  titleById,
} from "./titles";

export type View = "home" | "results" | "title" | "finding" | "playing";

export type Demo = {
  readonly view: View;
  readonly kind: Kind;
  readonly query: string;
  /** The highlighted poster or result. */
  readonly at: number;
  /** The title that is open, being found or playing. */
  readonly title: string;
  /** Its episode, as a place in `episodes()`. */
  readonly episode: number;
  readonly position: number;
  readonly paused: boolean;
  readonly volume: number;
  /** Milliseconds into the search for a stream. */
  readonly waited: number;
  /** Sources the visitor has turned down with Shift+F. */
  readonly passed: number;
};

export type DemoEvent =
  | { readonly type: "kind"; readonly kind: Kind }
  | { readonly type: "type"; readonly query: string }
  | { readonly type: "point"; readonly at: number }
  | { readonly type: "open"; readonly title: string }
  | { readonly type: "episode"; readonly at: number }
  | { readonly type: "play" }
  | { readonly type: "seek"; readonly position: number }
  | { readonly type: "tick"; readonly ms: number }
  | { readonly type: "key"; readonly key: string };

export const start = (kind: Kind = "films"): Demo => ({
  view: "home",
  kind,
  query: "",
  at: 0,
  title: shelf(kind)[0]?.id ?? "",
  episode: 0,
  position: 0,
  paused: false,
  volume: 80,
  waited: 0,
  passed: 0,
});

const SEEK = 10;
/** How long the demo takes to find a stream. Real ones vary. */
export const FOUND_AFTER = 2300;
const OPENS_AFTER = 3000;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The row of posters or results the arrow keys move along. */
export const choices = (demo: Demo): readonly Title[] =>
  demo.view === "results" ? search(demo.query) : shelf(demo.kind);

/** The title the screen is about, which is also what colors the page. */
export function current(demo: Demo): Title {
  const picked = demo.view === "home" || demo.view === "results" ? choices(demo)[demo.at] : null;
  return picked ?? titleById(demo.title);
}

export const playingEpisode = (demo: Demo): Episode | undefined =>
  episodes(current(demo))[demo.episode];

const firstEpisode = (title: Title) => title.stopped?.episode ?? 0;

function find(demo: Demo, title: Title, episode: number, passed = 0): Demo {
  const stopped = title.stopped;
  const resumes = stopped && (stopped.episode ?? 0) === episode;
  return {
    ...demo,
    view: "finding",
    kind: title.kind,
    title: title.id,
    episode,
    position: passed > 0 ? demo.position : resumes ? Math.round(stopped.at * title.seconds) : 0,
    paused: false,
    waited: 0,
    passed,
  };
}

function open(demo: Demo, title: Title): Demo {
  return {
    ...demo,
    view: "title",
    kind: title.kind,
    title: title.id,
    episode: firstEpisode(title),
  };
}

/** Home for the kind that was last looked at, with that title still chosen. */
function home(demo: Demo): Demo {
  const { kind, id } = current(demo);
  const at = Math.max(
    0,
    shelf(kind).findIndex((title) => title.id === id),
  );
  return { ...demo, view: "home", kind, query: "", at, title: id };
}

function next(demo: Demo): Demo {
  const title = titleById(demo.title);
  return demo.episode + 1 < episodes(title).length
    ? find(demo, title, demo.episode + 1)
    : home(demo);
}

/** One row up or down on the map of episodes, keeping the column where it can. */
function overSeasons(title: Title, at: number, way: 1 | -1): number {
  const all = episodes(title);
  const from = all[at];
  if (!from) return at;
  const row = all.flatMap((episode, index) =>
    episode.season === from.season + way ? [{ index, number: episode.number }] : [],
  );
  return (row.find((episode) => episode.number === from.number) ?? row.at(-1))?.index ?? at;
}

const FLAT = new Map([
  ["ArrowRight", 1],
  ["ArrowLeft", -1],
]);
const TALL = new Map<string, 1 | -1>([
  ["ArrowDown", 1],
  ["ArrowUp", -1],
]);

/** The key's answer, or the same state when the key means nothing here. */
function press(demo: Demo, key: string): Demo {
  const { view } = demo;
  const title = current(demo);
  const flat = FLAT.get(key);
  const tall = TALL.get(key);

  if (view === "home" || view === "results") {
    const row = choices(demo);
    const by = view === "home" ? (flat ?? 0) : (tall ?? 0);
    if (by) return { ...demo, at: clamp(demo.at + by, 0, Math.max(0, row.length - 1)) };
    if (view === "results" && key === "Escape") {
      return { ...demo, view: "home", query: "", at: 0 };
    }
    if (!row[demo.at]) return demo;
    if (view === "home" && key === " ") return open(demo, title);
    if (key !== "Enter") return demo;
    return view === "results" && title.seasons
      ? open(demo, title)
      : find(demo, title, firstEpisode(title));
  }

  if (view === "title") {
    if (key === "Escape") return home(demo);
    if (key === "Enter") return find(demo, title, demo.episode);
    const last = episodes(title).length - 1;
    if (flat) return { ...demo, episode: clamp(demo.episode + flat, 0, Math.max(0, last)) };
    if (tall) return { ...demo, episode: overSeasons(title, demo.episode, tall) };
    return demo;
  }

  if (view === "finding") return key === "Escape" || key === "q" ? home(demo) : demo;

  switch (key) {
    case " ":
      return { ...demo, paused: !demo.paused };
    case "ArrowRight":
    case "ArrowLeft":
      return {
        ...demo,
        position: clamp(demo.position + (flat ?? 0) * SEEK, 0, title.seconds - 1),
      };
    case "ArrowUp":
    case "ArrowDown":
      return { ...demo, volume: clamp(demo.volume - (tall ?? 0) * 5, 0, 100) };
    case "F":
      return title.kind === "youtube" ? demo : find(demo, title, demo.episode, demo.passed + 1);
    case "n":
      return title.seasons ? next(demo) : demo;
    case "q":
    case "Escape":
      return home(demo);
    default:
      return demo;
  }
}

export function step(demo: Demo, event: DemoEvent): Demo {
  switch (event.type) {
    case "kind":
      return { ...start(event.kind), volume: demo.volume };
    case "type": {
      if (!event.query.trim()) return { ...home(demo), at: 0 };
      return { ...demo, view: "results", query: event.query, at: 0 };
    }
    case "point":
      return { ...demo, at: event.at };
    case "open":
      return open(demo, titleById(event.title));
    case "episode":
      return { ...demo, episode: event.at };
    case "play":
      return find(
        demo,
        current(demo),
        demo.view === "title" ? demo.episode : firstEpisode(current(demo)),
      );
    case "seek":
      return { ...demo, position: clamp(event.position, 0, current(demo).seconds - 1) };
    case "tick":
      return tick(demo, event.ms);
    case "key":
      return press(demo, event.key);
  }
}

function tick(demo: Demo, ms: number): Demo {
  if (demo.view === "finding") {
    const waited = demo.waited + ms;
    return waited >= OPENS_AFTER ? { ...demo, view: "playing", waited } : { ...demo, waited };
  }
  if (demo.view !== "playing" || demo.paused) return demo;
  const position = demo.position + ms / 1000;
  if (position < current(demo).seconds) return { ...demo, position };
  return current(demo).seasons ? next(demo) : home(demo);
}

export type Lane = {
  readonly name: string;
  readonly share: number;
  readonly words: string;
  readonly state: "asking" | "out" | "won";
};

/** What each lane does when nothing was passed over: how far it gets, and by when. */
const RUNS = [
  { ends: 1100, share: 0.4, words: "No stream" },
  { ends: FOUND_AFTER, share: 1, words: "Stream found" },
  { ends: 5200, share: 1, words: "" },
  { ends: 7400, share: 1, words: "" },
] as const;

/** Four sources asked together. One has nothing, and the quickest of the rest wins. */
export function race(names: readonly string[], waited: number, passed = 0): readonly Lane[] {
  const count = Math.min(RUNS.length, names.length);
  return Array.from({ length: count }, (_, i): Lane => {
    const name = names[(i + passed) % names.length] ?? "";
    const run = count === 1 ? RUNS[1] : (RUNS[i] ?? RUNS[1]);
    const share = Math.min(run.share, (waited / run.ends) * run.share);
    if (waited < run.ends) {
      const won = waited >= FOUND_AFTER;
      return {
        name,
        share,
        words: won ? "Not needed" : waited < 500 ? "Asking" : "Looking",
        state: won ? "out" : "asking",
      };
    }
    return { name, share, words: run.words, state: run.words === "No stream" ? "out" : "won" };
  });
}

/** The source the stream came from. */
export const winner = (names: readonly string[], passed: number): string =>
  names.length === 1 ? (names[0] ?? "") : (names[(1 + passed) % names.length] ?? "");

export const isKind = (value: string): value is Kind => KINDS.some((kind) => kind === value);

/** 5:30, or 1:05:30 for the long ones. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(whole % 60)}`
    : `${minutes}:${pad(whole % 60)}`;
}
