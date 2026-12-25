import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";

import HomePageShell from "../app/(home)/home-page-shell";
import SupportPage from "../app/support/page";
import { SiteFooter } from "../components/layout/site-footer";
import { SponsorStrip } from "../components/support/sponsor-strip";
import { SponsorWall } from "../components/support/sponsor-wall";
import { docsSiteUrl } from "../lib/site";
import {
  facePath,
  homeLogos,
  mondayOf,
  nextFreeWeek,
  readmeSponsors,
  runningLogos,
  type Sponsor,
  sponsors,
  spots,
  wall,
  withSponsors,
} from "../lib/sponsors";
import { SPONSOR_URL, SUPPORT_PATH, supportWays } from "../lib/support";

/** The workshop list fetches, so it stays at its fallback here. */
const supportMarkup = () => renderToStaticMarkup(<SupportPage />);

const REPO_ROOT = path.resolve(import.meta.dir, "../../..");

describe("FUNDING.yml", () => {
  const funding = fs.readFileSync(path.join(REPO_ROOT, ".github/FUNDING.yml"), "utf-8");

  test("points GitHub's sponsor button at the same account the site links to", () => {
    const handle = new URL(SPONSOR_URL).pathname.split("/").pop();
    expect(funding).toContain(`github: [${handle}]`);
  });

  test("points its custom button at the support page", () => {
    expect(funding).toMatch(new RegExp(`custom:.*${SUPPORT_PATH}`));
  });
});

const friend: Sponsor = { name: "A friend", spot: "wall", since: "2026-12-01" };
const boat: Sponsor = {
  name: "Boat Works",
  spot: "readme",
  since: "2026-12-03",
  logo: "/sponsors/boat.svg",
};
const moon: Sponsor = {
  name: "Moon & Co",
  spot: "home",
  since: "2026-12-04",
  url: "https://example.test/?a=1&b=2",
};
const launch: Sponsor = {
  name: "Launch Inc",
  spot: "week",
  since: "2026-12-02",
  weeks: ["2026-12-28", "2027-01-04"],
};
const list: readonly Sponsor[] = [moon, launch, boat, friend];
const names = (some: readonly Sponsor[]) => some.map((sponsor) => sponsor.name);
const at = (day: string) => Date.parse(`${day}T12:00:00Z`);

describe("the supporters wall", () => {
  test("names everyone who ever gave, in the order they came, even after they stop", () => {
    const stopped: Sponsor = { ...boat, ended: true };
    expect(names(wall([moon, launch, stopped, friend]))).toEqual([
      "A friend",
      "Launch Inc",
      "Boat Works",
      "Moon & Co",
    ]);
  });

  test("a GitHub name gives a picture from this site and a link; a bare name gives neither", () => {
    const html = renderToStaticMarkup(
      <SponsorWall sponsors={[{ ...friend, name: "Octo", github: "OctoCat" }, friend]} />,
    );
    expect(html).toContain('src="/sponsors/people/octocat.png"');
    expect(html).toContain('href="https://github.com/OctoCat"');
    // A sponsor with no address is plain text, never a dead link.
    expect(html.match(/<a /g)).toHaveLength(1);
  });
});

describe("where a logo is shown", () => {
  test("a week runs from its Monday to the end of its Sunday, then the logo comes down", () => {
    expect(names(homeLogos(at("2026-12-27"), list))).toEqual(["Moon & Co"]);
    expect(names(homeLogos(at("2026-12-28"), list))).toEqual(["Moon & Co", "Launch Inc"]);
    expect(names(homeLogos(Date.parse("2027-01-10T23:59:59Z"), list))).toContain("Launch Inc");
    expect(names(homeLogos(at("2027-01-11"), list))).toEqual(["Moon & Co"]);
  });

  test("the next free week skips the weeks somebody has", () => {
    expect(nextFreeWeek(at("2026-12-24"), [])).toBe("2026-12-28");
    expect(nextFreeWeek(at("2026-12-24"), list)).toBe("2027-01-11");
    // A Monday is already running, so it is never on offer.
    expect(nextFreeWeek(at("2026-12-28"), [])).toBe("2027-01-04");
  });

  test("a monthly sponsor who stops loses the logo and keeps the name", () => {
    const stopped = list.map((sponsor): Sponsor =>
      sponsor.spot === "home" ? { ...sponsor, ended: true } : sponsor,
    );
    expect(names(runningLogos(at("2026-12-28"), stopped))).toEqual(["Launch Inc", "Boat Works"]);
    expect(readmeSponsors(docsSiteUrl, stopped)).toContain("Moon &amp; Co");
  });

  test("the home page shows the logo, marks the link as paid and says how to join", () => {
    const html = renderToStaticMarkup(
      <SponsorStrip sponsors={homeLogos(at("2026-12-28"), list)} />,
    );
    expect(html).toContain("Moon &amp; Co");
    expect(html).toContain(`href="${SUPPORT_PATH}"`);
    expect(html).toContain('rel="sponsored');
  });

  test("the README shows logos and the wall, and nothing outside its markers moves", () => {
    const block = readmeSponsors(docsSiteUrl, list);
    expect(block).toContain(`src="${docsSiteUrl}/sponsors/boat.svg"`);
    expect(block).toContain("A friend");
    const empty = `before\n${readmeSponsors(docsSiteUrl, [])}\nafter\n`;
    expect(withSponsors(empty, block)).toBe(`before\n${block}\nafter\n`);
    expect(() => withSponsors("no markers", block)).toThrow("sponsors:start");
  });
});

describe("the committed list", () => {
  test("is what the README shows", () => {
    const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf-8");
    // Out of date? Run `bun run sponsors` in apps/docs.
    expect(readme).toContain(readmeSponsors(docsSiteUrl));
  });

  test("has a file in the repo for every logo and face", () => {
    const pictures = sponsors.flatMap(({ logo, github }) => [
      ...(logo ? [logo] : []),
      ...(github ? [facePath(github)] : []),
    ]);
    for (const picture of pictures) {
      expect(fs.existsSync(path.join(REPO_ROOT, "apps/docs/public", picture))).toBe(true);
    }
  });

  test("uses Mondays, and gives no week to two companies", () => {
    const weeks = sponsors.flatMap((sponsor) => (sponsor.spot === "week" ? sponsor.weeks : []));
    for (const week of weeks) expect(mondayOf(at(week))).toBe(week);
    expect(new Set(weeks).size).toBe(weeks.length);
  });
});

describe("support entry points", () => {
  test("the home page and the footer both reach the support page", () => {
    expect(renderToStaticMarkup(<HomePageShell />)).toContain(`href="${SUPPORT_PATH}"`);
    expect(renderToStaticMarkup(<SiteFooter />)).toContain(`href="${SUPPORT_PATH}"`);
  });

  test("the support page asks once, says the link leaves and shows every spot", () => {
    const html = supportMarkup();
    expect(html.split(SPONSOR_URL)).toHaveLength(2);
    expect(html).toMatch(/Sponsor on GitHub.*opens in a new tab/);
    for (const spot of spots) expect(html).toContain(spot.gives.replaceAll("'", "&#x27;"));
  });

  test("it promises that nothing is held back from people who do not pay", () => {
    expect(supportMarkup()).toContain("no paid tier");
  });

  test("every way to help names where it goes", () => {
    for (const way of supportWays()) {
      expect(way.href.length).toBeGreaterThan(1);
      expect(way.external).toBe(/^https?:\/\//.test(way.href));
    }
  });
});
