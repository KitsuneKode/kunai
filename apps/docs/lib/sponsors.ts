/**
 * Who backs Kunai, and where each of them is shown.
 *
 * To add a sponsor: add one entry to `sponsors`, put a logo in
 * `public/sponsors/` if there is one, and run `bun run sponsors` in `apps/docs`
 * to update the README. The home page, `/support` and the README all read this
 * list. It is written by hand because a name on a public page is something a
 * sponsor agrees to, never something an API tells us.
 */
export type TierId = "lantern" | "boat" | "moon";

export type Sponsor = {
  readonly name: string;
  readonly tier: TierId;
  /** Where the name or logo links. Leave out for a sponsor who wants no link. */
  readonly url?: string;
  /** A path under `public/`, such as `/sponsors/acme.svg`. Light on dark, wider than tall. */
  readonly logo?: string;
};

export const sponsors: readonly Sponsor[] = [];

export type Place = "home" | "support" | "readme";

export type Tier = {
  readonly id: TierId;
  readonly title: string;
  readonly for: string;
  readonly gives: readonly string[];
  readonly shownOn: readonly Place[];
};

/**
 * What each kind of sponsor gets, in placements only. Amounts live on GitHub,
 * so a price is never written in two places.
 */
export const tiers: readonly Tier[] = [
  {
    id: "lantern",
    title: "Lantern",
    for: "For a person",
    gives: ["Your name on this page, with a link if you want one"],
    shownOn: ["support"],
  },
  {
    id: "boat",
    title: "Boat",
    for: "For a company",
    gives: ["Your logo on this page", "Your logo in the README on GitHub"],
    shownOn: ["support", "readme"],
  },
  {
    id: "moon",
    title: "Moon",
    for: "For the company that leads",
    gives: ["Your logo on the home page", "First in the README and on this page"],
    shownOn: ["home", "support", "readme"],
  },
];

const RANK: Readonly<Record<TierId, number>> = { moon: 0, boat: 1, lantern: 2 };

/** The sponsors a place shows, the leading ones first. */
export function sponsorsFor(place: Place, list: readonly Sponsor[] = sponsors): readonly Sponsor[] {
  const shown = new Set(tiers.filter((tier) => tier.shownOn.includes(place)).map(({ id }) => id));
  return list
    .filter((sponsor) => shown.has(sponsor.tier))
    .toSorted((a, b) => RANK[a.tier] - RANK[b.tier]);
}

export const README_START = "<!-- sponsors:start -->";
export const README_END = "<!-- sponsors:end -->";

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** The README's sponsor block, between its two markers. */
export function readmeSponsors(site: string, list: readonly Sponsor[] = sponsors): string {
  const shown = sponsorsFor("readme", list).map((sponsor) => {
    const face = sponsor.logo
      ? `<img src="${site}${sponsor.logo}" alt="${escape(sponsor.name)}" height="48" />`
      : escape(sponsor.name);
    return sponsor.url ? `<a href="${escape(sponsor.url)}">${face}</a>` : face;
  });
  const body =
    shown.length > 0
      ? `<p align="center">\n  ${shown.join("\n  ")}\n</p>`
      : `No company sponsors Kunai yet. [Your logo could be here](${site}/support).`;
  return `${README_START}\n\n${body}\n\n${README_END}`;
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
