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
  readmeSponsors,
  type Sponsor,
  sponsors,
  sponsorsFor,
  tiers,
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

describe("SponsorWall", () => {
  test("an empty list says so", () => {
    expect(renderToStaticMarkup(<SponsorWall sponsors={[]} />)).toContain("No sponsors yet");
  });

  test("a populated list names each sponsor and links only those with a url", () => {
    const html = renderToStaticMarkup(
      <SponsorWall
        sponsors={[
          { name: "Acme Anime Club", tier: "boat", url: "https://example.test/" },
          { name: "A friend", tier: "lantern" },
        ]}
      />,
    );
    expect(html).not.toContain("No sponsors yet");
    expect(html).toContain("Acme Anime Club");
    expect(html).toContain('href="https://example.test/"');
    expect(html).toContain("A friend");
    // A sponsor with no url is plain text, never a dead link.
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  test("the committed list is what the page renders", () => {
    // Guards the declaration -> reader seam: adding a sponsor to the list must
    // be enough for them to appear, with no second place to edit.
    const html = renderToStaticMarkup(<SponsorWall sponsors={sponsorsFor("support")} />);
    if (sponsors.length === 0) expect(html).toContain("No sponsors yet");
    for (const sponsor of sponsors) expect(html).toContain(sponsor.name);
  });
});

describe("where a sponsor is shown", () => {
  const list: readonly Sponsor[] = [
    { name: "A friend", tier: "lantern" },
    { name: "Boat Works", tier: "boat", logo: "/sponsors/boat.svg" },
    { name: "Moon & Co", tier: "moon", url: "https://example.test/?a=1&b=2" },
  ];
  const names = (place: Parameters<typeof sponsorsFor>[0]) =>
    sponsorsFor(place, list).map((sponsor) => sponsor.name);

  test("each tier appears where its card says, the leading ones first", () => {
    expect(names("home")).toEqual(["Moon & Co"]);
    expect(names("readme")).toEqual(["Moon & Co", "Boat Works"]);
    expect(names("support")).toEqual(["Moon & Co", "Boat Works", "A friend"]);
  });

  test("the home page keeps a place for the next one", () => {
    const html = renderToStaticMarkup(<SponsorStrip sponsors={sponsorsFor("home", list)} />);
    expect(html).toContain("Moon &amp; Co");
    expect(html).toContain("Your logo here");
    expect(html).toContain('rel="sponsored');
  });

  test("the README shows logos and names, and nothing outside its markers moves", () => {
    const block = readmeSponsors(docsSiteUrl, list);
    expect(block).toContain(`src="${docsSiteUrl}/sponsors/boat.svg"`);
    expect(block).toContain("Moon &amp; Co");
    expect(block).not.toContain("A friend");
    const empty = `before\n${readmeSponsors(docsSiteUrl, [])}\nafter\n`;
    expect(withSponsors(empty, block)).toBe(`before\n${block}\nafter\n`);
    expect(() => withSponsors("no markers", block)).toThrow("sponsors:start");
  });

  test("the committed README shows the committed list", () => {
    const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf-8");
    // Out of date? Run `bun run sponsors` in apps/docs.
    expect(readme).toContain(readmeSponsors(docsSiteUrl));
  });

  test("a logo in the list is a file in the repo", () => {
    for (const { logo } of sponsors) {
      if (logo) expect(fs.existsSync(path.join(REPO_ROOT, "apps/docs/public", logo))).toBe(true);
    }
  });
});

describe("support entry points", () => {
  test("the home page and the footer both reach the support page", () => {
    expect(renderToStaticMarkup(<HomePageShell />)).toContain(`href="${SUPPORT_PATH}"`);
    expect(renderToStaticMarkup(<SiteFooter />)).toContain(`href="${SUPPORT_PATH}"`);
  });

  test("the support page asks at the top and beside what it gives, and says the link leaves", () => {
    const html = supportMarkup();
    expect(html.split(SPONSOR_URL)).toHaveLength(3);
    expect(html).toMatch(/Sponsor on GitHub.*opens in a new tab/);
    for (const tier of tiers) for (const gift of tier.gives) expect(html).toContain(gift);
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
