/**
 * What the terminal on the home page can find.
 *
 * Five are Blender's open films, licensed CC BY by the people who made them. The
 * rest do not exist: their pictures are Kunai's own, so the page never shows
 * artwork that belongs to somebody else.
 */

/** The four kinds, which are also the four colors of the site. */
export const KINDS = ["films", "series", "anime", "youtube"] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_NAME = {
  films: "Film",
  series: "Series",
  anime: "Anime",
  youtube: "YouTube",
} satisfies Record<Kind, string>;

/** The tab each kind is under in the app, where films and series share one. */
export const KIND_TAB = {
  films: "Series & films",
  series: "Series & films",
  anime: "Anime",
  youtube: "YouTube",
} satisfies Record<Kind, string>;

export type Title = {
  readonly id: string;
  readonly name: string;
  readonly kind: Kind;
  readonly year: number;
  readonly line: string;
  readonly seconds: number;
  /** Episodes in each season. Films and videos have none. */
  readonly seasons?: readonly number[];
  /** A few seconds of the real film, for the player window. */
  readonly clip?: string;
  /** Where the visitor "stopped": a share of the running time, and the episode. */
  readonly stopped?: { readonly at: number; readonly episode?: number };
  /** Blender's own films. Everything else is made up. */
  readonly open?: boolean;
};

export const TITLES: readonly Title[] = [
  {
    id: "sintel",
    name: "Sintel",
    kind: "films",
    year: 2010,
    line: "A young woman crosses the world to find the small dragon she once nursed back to health.",
    seconds: 888,
    clip: "sintel",
    stopped: { at: 0.31 },
    open: true,
  },
  {
    id: "cosmos",
    name: "Cosmos Laundromat",
    kind: "films",
    year: 2015,
    line: "A sheep who has had enough of his island meets a salesman with an unusual offer.",
    seconds: 731,
    open: true,
  },
  {
    id: "tears",
    name: "Tears of Steel",
    kind: "films",
    year: 2012,
    line: "Old friends meet again in Amsterdam to save the world from very large robots.",
    seconds: 734,
    open: true,
  },
  {
    id: "orbit",
    name: "Low Orbit",
    kind: "films",
    year: 2024,
    line: "Two salvagers have ninety minutes of air and one argument to finish.",
    seconds: 6720,
  },
  {
    id: "bus",
    name: "Night Bus 41",
    kind: "series",
    year: 2025,
    line: "The last bus of the night keeps picking up a passenger nobody else can describe.",
    seconds: 2580,
    seasons: [10, 12, 8],
    stopped: { at: 0.63, episode: 13 },
  },
  {
    id: "cedar",
    name: "Cedar & Static",
    kind: "series",
    year: 2026,
    line: "A forest ranger hears her own voice on a frequency that closed in 1987.",
    seconds: 2880,
    seasons: [8],
  },
  {
    id: "moth",
    name: "Moth Season",
    kind: "anime",
    year: 2025,
    line: "Every lamp in the city has a keeper. Tonight one of them quit.",
    seconds: 1420,
    seasons: [12, 13],
    stopped: { at: 0.42, episode: 4 },
  },
  {
    id: "lantern",
    name: "Lantern Tide",
    kind: "anime",
    year: 2026,
    line: "Once a year the sea gives back what it took. Mio rows out to ask for her brother.",
    seconds: 1420,
    seasons: [12],
  },
  {
    id: "snow",
    name: "Snowline Station",
    kind: "anime",
    year: 2026,
    line: "A stationmaster, one train a day, and a village that is slowly coming back.",
    seconds: 1420,
    seasons: [12, 12],
  },
  {
    id: "llamigos",
    name: "Caminandes 3: Llamigos",
    kind: "youtube",
    year: 2016,
    line: "Koro the llama meets Oti, a small penguin with the same taste in berries.",
    seconds: 150,
    clip: "llamigos",
    open: true,
  },
  {
    id: "bunny",
    name: "Big Buck Bunny",
    kind: "youtube",
    year: 2008,
    line: "A very large rabbit runs out of patience with three very small bullies.",
    seconds: 597,
    open: true,
  },
];

export const titleById = (id: string): Title => {
  const found = TITLES.find((title) => title.id === id);
  if (!found) throw new Error(`No demo title called ${id}`);
  return found;
};

export const shelf = (kind: Kind): readonly Title[] =>
  TITLES.filter((title) => title.kind === kind);

/** Titles whose name or kind has every word, names that start with the search first. */
export function search(query: string): readonly Title[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const first = words[0] ?? "";
  return TITLES.filter((title) => {
    const text = `${title.name} ${KIND_NAME[title.kind]} ${title.kind}`.toLowerCase();
    return words.every((word) => text.includes(word));
  }).toSorted(
    (a, b) =>
      Number(b.name.toLowerCase().startsWith(first)) -
      Number(a.name.toLowerCase().startsWith(first)),
  );
}

export type Episode = { readonly season: number; readonly number: number; readonly rating: number };

/** A made-up score out of ten that never changes, so the map looks the same on every visit. */
function rating(title: Title, index: number): number {
  let seed = title.year + index * 97;
  for (const letter of title.id) seed = (seed * 31 + letter.charCodeAt(0)) % 9973;
  return Math.round((6.4 + ((seed * 7919) % 100) / 33) * 10) / 10;
}

/** Every episode in order. The place in this list is how the demo names one. */
export function episodes(title: Title): readonly Episode[] {
  return (title.seasons ?? []).flatMap((count, season) =>
    Array.from({ length: count }, (_, i) => ({
      season: season + 1,
      number: i + 1,
      rating: rating(title, season * 100 + i),
    })),
  );
}
