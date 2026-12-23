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
  /** A path under `public/`, such as `/sponsors/acme.svg`. Wider than tall, and readable on white and on black. */
  readonly logo?: string;
};

export const sponsors: readonly Sponsor[] = [];

export type Place = "home" | "support" | "readme";

export type Tier = {
  readonly id: TierId;
  readonly title: string;
  readonly gives: string;
  readonly suits: string;
  readonly shownOn: readonly Place[];
};

/**
 * What each kind of sponsor gets, in placements only. Amounts live on GitHub,
 * so a price is never written in two places.
 */
export const tiers: readonly Tier[] = [
  {
    id: "lantern",
    title: "Your name here",
    gives: "Your name on this page, with a link if you want one.",
    suits: "For someone who watches with Kunai and wants it to last.",
    shownOn: ["support"],
  },
  {
    id: "boat",
    title: "Your logo in the README",
    gives: "Your logo in Kunai's README on GitHub, and on this page.",
    suits: "For a company whose users read READMEs: developer tools, terminals, hosting.",
    shownOn: ["support", "readme"],
  },
  {
    id: "moon",
    title: "Your logo on the home page",
    gives: "Your logo on the home page, in the README and on this page, ahead of the others.",
    suits: "For a company that wants to be seen by everyone who comes to install Kunai.",
    shownOn: ["home", "support", "readme"],
  },
];

const RANK = { moon: 0, boat: 1, lantern: 2 } satisfies Record<TierId, number>;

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
      : `[See how your company can appear in this README](${site}/support#tiers).`;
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
