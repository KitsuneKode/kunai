/**
 * Who backs Kunai, and where each of them is shown.
 *
 * To add someone: add one entry to `sponsors` and run `bun run sponsors` in
 * `apps/docs`. It fetches the pictures and updates the README; the home page and
 * `/support` read this list. The same command names anybody who sponsors
 * publicly on GitHub and is missing here, and any monthly sponsor here who has
 * stopped. The list is written by hand because a
 * private sponsor asked not to be named.
 */

type Backer = {
  readonly name: string;
  /** The day they first gave, `2026-12-28`. The wall runs in this order. */
  readonly since: string;
  /** Their GitHub name. Gives the wall a picture, and a link when there is no `url`. */
  readonly github?: string;
  /** Where the name or logo links. */
  readonly url?: string;
  /** A path under `public/`, such as `/sponsors/acme.svg`. Wider than tall, and readable on white and on black. */
  readonly logo?: string;
};

/** Gave once. On the wall for good. */
type Supporter = Backer & { readonly spot: "wall" };

/** Paid for one or more weeks. Each is the Monday it starts on. */
type WeekSponsor = Backer & { readonly spot: "week"; readonly weeks: readonly string[] };

/** Pays every month. `ended` takes the logo down when they stop; the wall keeps their name. */
type MonthSponsor = Backer & { readonly spot: "readme" | "home"; readonly ended?: true };

export type Sponsor = Supporter | WeekSponsor | MonthSponsor;
export type SpotId = Sponsor["spot"];

export const sponsors: readonly Sponsor[] = [];

export type Spot = {
  readonly id: SpotId;
  readonly title: string;
  /** What it costs. The tiers on GitHub Sponsors must say the same. */
  readonly paid: string;
  readonly gives: string;
  readonly after: string;
};

/** What each way of giving costs and gets. */
export const spots: readonly Spot[] = [
  {
    id: "wall",
    title: "A place on the wall",
    paid: "Any amount, once",
    gives: "Your picture and name on this page and in the README, next to everyone else's.",
    after: "It stays for good. Nothing to renew.",
  },
  {
    id: "week",
    title: "A week on the home page",
    paid: "$25 for seven days",
    gives:
      "Your logo on the home page and on this page, Monday to Sunday. There is one weekly sponsor at a time, next to the monthly ones.",
    after: "When the week ends the logo comes down and your name stays on the wall.",
  },
  {
    id: "readme",
    title: "Your logo in the README",
    paid: "$25 a month",
    gives: "Your logo in Kunai's README on GitHub and on this page.",
    after: "Stop on GitHub whenever you like. Your name stays on the wall.",
  },
  {
    id: "home",
    title: "Your logo on the home page",
    paid: "$75 a month",
    gives: "Your logo on the home page, in the README and on this page, ahead of the others.",
    after: "Stop on GitHub whenever you like. Your name stays on the wall.",
  },
];

const DAY_MS = 86_400_000;
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The Monday of the week `now` falls in, by UTC. */
export function mondayOf(now: number): string {
  const weekday = (new Date(now).getUTCDay() + 6) % 7;
  return dayOf(now - weekday * DAY_MS);
}

/** Everyone who ever gave, first to last. Nobody leaves the wall. */
export function wall(list: readonly Sponsor[] = sponsors): readonly Sponsor[] {
  return list.toSorted((a, b) => a.since.localeCompare(b.since) || a.name.localeCompare(b.name));
}

function monthly(list: readonly Sponsor[], spot: "readme" | "home"): readonly Sponsor[] {
  return wall(list).filter((sponsor) => sponsor.spot === spot && !sponsor.ended);
}

/** The company that has the home page this week, if one does. */
export function thisWeek(now: number, list: readonly Sponsor[] = sponsors): Sponsor | undefined {
  const monday = mondayOf(now);
  return list.find((sponsor) => sponsor.spot === "week" && sponsor.weeks.includes(monday));
}

/** The first Monday from next week on that nobody has paid for. */
export function nextFreeWeek(now: number, list: readonly Sponsor[] = sponsors): string {
  const taken = new Set(list.flatMap((sponsor) => (sponsor.spot === "week" ? sponsor.weeks : [])));
  let monday = Date.parse(mondayOf(now)) + 7 * DAY_MS;
  while (taken.has(dayOf(monday))) monday += 7 * DAY_MS;
  return dayOf(monday);
}

/** The logos the home page shows on a given day: monthly ones, then this week's. */
export function homeLogos(now: number, list: readonly Sponsor[] = sponsors): readonly Sponsor[] {
  const week = thisWeek(now, list);
  return [...monthly(list, "home"), ...(week ? [week] : [])];
}

/** The README's logos. Never by date: the README only changes when somebody commits. */
export function readmeLogos(list: readonly Sponsor[] = sponsors): readonly Sponsor[] {
  return [...monthly(list, "home"), ...monthly(list, "readme")];
}

/** Every logo running today, the leading ones first. */
export function runningLogos(now: number, list: readonly Sponsor[] = sponsors): readonly Sponsor[] {
  return [...homeLogos(now, list), ...monthly(list, "readme")];
}

export const sponsorHref = ({ url, github }: Sponsor): string | undefined =>
  url ?? (github ? `https://github.com/${github}` : undefined);

/** Pictures are copied into the site, so a visitor's browser never asks GitHub for them. */
export const facePath = (github: string) => `/sponsors/people/${github.toLowerCase()}.png`;

export const README_START = "<!-- sponsors:start -->";
export const README_END = "<!-- sponsors:end -->";

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

function readmeRow(faces: readonly { sponsor: Sponsor; image?: string; height: number }[]): string {
  const shown = faces.map(({ sponsor, image, height }) => {
    const name = escape(sponsor.name);
    const face = image
      ? `<img src="${escape(image)}" alt="${name}" title="${name}" height="${height}" />`
      : name;
    const href = sponsorHref(sponsor);
    return href ? `<a href="${escape(href)}">${face}</a>` : face;
  });
  return `<p align="center">\n  ${shown.join("\n  ")}\n</p>`;
}

/** The README's sponsor block, between its two markers. */
export function readmeSponsors(site: string, list: readonly Sponsor[] = sponsors): string {
  const logos = readmeLogos(list).map((sponsor) => ({
    sponsor,
    image: sponsor.logo && `${site}${sponsor.logo}`,
    height: 48,
  }));
  const people = wall(list).map((sponsor) => ({
    sponsor,
    image: sponsor.github && `${site}${facePath(sponsor.github)}`,
    height: 48,
  }));
  const parts = [
    ...(logos.length > 0 ? [readmeRow(logos)] : []),
    ...(people.length > 0 ? [`Everyone who has backed Kunai:`, readmeRow(people)] : []),
    `[Join the wall or put your logo here](${site}/support#spots).`,
  ];
  return `${README_START}\n\n${parts.join("\n\n")}\n\n${README_END}`;
}

/** Puts the block into a README, or says why it cannot. */
export function withSponsors(readme: string, block: string): string {
  const start = readme.indexOf(README_START);
  const end = readme.indexOf(README_END);
  if (start < 0 || end < start) {
    throw new Error(`The README needs ${README_START} followed by ${README_END}.`);
  }
  return readme.slice(0, start) + block + readme.slice(end + README_END.length);
}
