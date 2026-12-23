/**
 * The invented titles and artwork the playable terminal shows.
 *
 * None of these films or series exist, and no real poster is used: a marketing
 * page is not the place to show somebody else's artwork.
 */

export type StageTitle = {
  readonly id: string;
  readonly t: string;
  readonly jp?: string;
  readonly k: "anime" | "series" | "movie" | "youtube";
  readonly y: number;
  readonly m: string;
  readonly g: string;
  readonly s: string;
  /** Lettering colour and face on the poster. */
  readonly c: string;
  readonly f: "display" | "body";
};

const TITLES: readonly StageTitle[] = [
  {
    id: "lantern",
    t: "Lantern Tide",
    jp: "灯籠の潮",
    k: "anime",
    y: 2026,
    m: "12 episodes",
    g: "Drama, folklore",
    s: "Once a year the sea gives back what it took. Mio rows out to ask for her brother.",
    c: "#fff1d6",
    f: "display",
  },
  {
    id: "bus",
    t: "Night Bus 41",
    k: "series",
    y: 2025,
    m: "2 seasons",
    g: "Mystery",
    s: "The last bus of the night keeps picking up a passenger nobody else can describe.",
    c: "#ffe39a",
    f: "body",
  },
  {
    id: "orbit",
    t: "Low Orbit",
    k: "movie",
    y: 2024,
    m: "1 h 52 min",
    g: "Science fiction",
    s: "Two salvagers have ninety minutes of air and one argument to finish.",
    c: "#ffe8d2",
    f: "display",
  },
  {
    id: "snow",
    t: "Snowline Station",
    jp: "雪線駅",
    k: "anime",
    y: 2026,
    m: "24 episodes",
    g: "Slice of life",
    s: "A stationmaster, one train a day, and a village that is slowly coming back.",
    c: "#eef4ff",
    f: "body",
  },
  {
    id: "salt",
    t: "The Salt Road",
    k: "movie",
    y: 2023,
    m: "2 h 21 min",
    g: "Adventure",
    s: "Nine strangers carry one flag across a desert that has already swallowed two armies.",
    c: "#fff0c9",
    f: "display",
  },
  {
    id: "cedar",
    t: "Cedar & Static",
    k: "series",
    y: 2026,
    m: "8 episodes",
    g: "Thriller",
    s: "A forest ranger hears her own voice on a frequency that closed in 1987.",
    c: "#f3f8dc",
    f: "body",
  },
  {
    id: "moth",
    t: "Moth Season",
    jp: "蛾の季節",
    k: "anime",
    y: 2025,
    m: "10 episodes",
    g: "Fantasy",
    s: "Every lamp in the city has a keeper. Tonight one of them quit.",
    c: "#fff0c2",
    f: "display",
  },
  {
    id: "bridge",
    t: "How Bridges Breathe",
    k: "youtube",
    y: 2026,
    m: "18 min",
    g: "Span & Load",
    s: "Why a kilometre of steel has to move, and what happens when it cannot.",
    c: "#ffffff",
    f: "body",
  },
];

type Crop = "wide" | "card";
type Options = {
  readonly letter?: boolean | undefined;
  /** Moves the view inside a wider picture, so one picture gives many episode stills. */
  readonly shift?: number | null | undefined;
};

const pictures = new Map<string, HTMLImageElement>();
const cache = new Map<string, HTMLCanvasElement>();
const CACHE_LIMIT = 260;

const by: Readonly<Record<string, StageTitle>> = Object.fromEntries(
  TITLES.map((title) => [title.id, title]),
);

/**
 * `wide` fills a scene, `tall` fills one on a phone, `card` is a poster, and
 * `door` is the small crop on the docs page. Only the scenes have a `tall`.
 */
export const stagePicture = (id: string, crop: Crop | "tall" | "door") =>
  `/stage/${id}-${crop}.webp`;

const asked = new Set<string>();
const watchers = new Set<() => void>();

/** Calls back each time a picture that was asked for has arrived. */
function watch(onReady: () => void): () => void {
  watchers.add(onReady);
  return () => watchers.delete(onReady);
}

/** Fetches one picture the first time a screen needs it, so a glance costs one download. */
function ask(key: string, src: string): void {
  if (asked.has(key)) return;
  asked.add(key);
  const image = new Image();
  image.addEventListener("load", () => {
    pictures.set(key, image);
    for (const ready of watchers) ready();
  });
  image.src = src;
}

/** The page's own font families, resolved once per draw so a late font still lands. */
export function stageFont(face: StageTitle["f"] | "mono"): string {
  const name = { display: "--font-display", body: "--font-sans", mono: "--font-mono" }[face];
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "sans-serif";
}

function letterPoster(g: CanvasRenderingContext2D, title: StageTitle, w: number, h: number) {
  const lines: string[] = [];
  for (const word of title.t.split(" ")) {
    const last = lines.at(-1);
    if (last && (last.length < 4 || word.length < 3)) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  let size = w * 0.3;
  const face = stageFont(title.f);
  const apply = () => {
    g.font = `${title.f === "display" ? 400 : 700} ${size}px ${face}`;
  };
  apply();
  while (Math.max(...lines.map((line) => g.measureText(line).width)) > w * 0.84) {
    size *= 0.94;
    apply();
  }
  const block = lines.length * size * 0.98;
  const shade = g.createLinearGradient(0, h - block - w * 0.5, 0, h);
  shade.addColorStop(0, "#00000000");
  shade.addColorStop(1, "#000000a0");
  g.fillStyle = shade;
  g.fillRect(0, 0, w, h);
  g.fillStyle = title.c;
  lines.forEach((line, i) =>
    g.fillText(line, w * 0.08, h - w * 0.1 - (lines.length - 1 - i) * size * 0.98),
  );
}

function get(
  id: string,
  width: number,
  height: number,
  { letter = false, shift = null }: Options = {},
): HTMLCanvasElement {
  const w = Math.max(8, Math.round(width));
  const h = Math.max(8, Math.round(height));
  const key = [id, w, h, letter, shift].join();
  const hit = cache.get(key);
  if (hit) return hit;

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  const title = by[id];
  if (!g || !title) return canvas;

  const tall = w < h;
  const crop: Crop = tall ? "card" : "wide";
  const image = pictures.get(`${id}-${crop}`);
  if (!image) {
    // Never cached: the picture is on its way and the screen is redrawn when it lands.
    ask(`${id}-${crop}`, stagePicture(id, crop));
    g.fillStyle = "#1b1a18";
    g.fillRect(0, 0, w, h);
    return canvas;
  }

  g.imageSmoothingQuality = "high";
  const zoom = shift === null ? 1 : 1.7 + ((shift * 7) % 5) * 0.12;
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight) * zoom;
  const [W, H] = [image.naturalWidth * scale, image.naturalHeight * scale];
  const fx = shift === null ? (tall ? 0.5 : 0.8) : 0.55 + 0.45 * ((shift * 0.37) % 1);
  const fy = shift === null ? (tall ? 0.2 : 0.5) : 0.2 + ((shift * 0.53) % 1) * 0.6;
  g.drawImage(image, (w - W) * fx, (h - H) * fy, W, H);
  if (letter) letterPoster(g, title, w, h);

  const oldest = cache.keys().next().value;
  if (cache.size > CACHE_LIMIT && oldest !== undefined) cache.delete(oldest);
  cache.set(key, canvas);
  return canvas;
}

export const Art = { T: TITLES, by, watch, get, clear: () => cache.clear() };

const foxes = new Map<string, HTMLImageElement>();

export function foxImage(pose: string): HTMLImageElement {
  let image = foxes.get(pose);
  if (!image) {
    image = new Image();
    image.src = `/brand/fox/${pose}.webp`;
    foxes.set(pose, image);
  }
  return image;
}
