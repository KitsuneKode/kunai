import { JsonLd } from "@/components/layout/json-ld";
import { PageHead } from "@/components/layout/page-head";
import { Placement } from "@/components/support/placement";
import { SponsorFace } from "@/components/support/sponsor-face";
import { SponsorWall } from "@/components/support/sponsor-wall";
import { docsGithubDiscussionsUrl } from "@/lib/docs-github";
import { pageBreadcrumbJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import { nextFreeWeek, runningLogos, spots, wall } from "@/lib/sponsors";
import { SPONSOR_FUNDS, SPONSOR_URL, SUPPORT_PATH, supportWays } from "@/lib/support";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const dynamic = "force-static";
/** Hourly, so a week on the home page starts and ends on its Monday without a deploy. */
export const revalidate = 3600;

export const metadata: Metadata = buildPageMetadata({
  title: "Sponsor Kunai | Give once, or by the week or month",
  absoluteTitle: true,
  description:
    "Support Kunai through GitHub Sponsors. Give once and stay on the supporters wall, or show your logo on the home page or in the README for a week or a month.",
  socialDescription: "Help fix broken streams and test playback on Linux, macOS and Windows.",
  path: SUPPORT_PATH,
  socialImage: "segment",
});

function Out({
  href,
  className,
  children,
}: {
  readonly href: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <a href={href} className={className} target="_blank" rel="noreferrer noopener">
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

const weekStart = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

export default function SupportPage() {
  const now = Date.now();
  const logos = runningLogos(now);
  const backers = wall();
  return (
    <main id="content">
      <JsonLd data={pageBreadcrumbJsonLd("Sponsor Kunai", SUPPORT_PATH)} />
      <PageHead color="films" print="boat" title="Help keep Kunai playing">
        <p className="lead">
          When a site changes, an episode that played yesterday can stop working. Your support pays
          for the time to find the change, fix it and test playback again.
        </p>
        <div className="actions">
          <Out href={SPONSOR_URL} className="button button--ink">
            Sponsor on GitHub
          </Out>
          <a href="#spots" className="link">
            See where you would appear
          </a>
        </div>
      </PageHead>

      {logos.length > 0 ? (
        <section className="band" aria-labelledby="sponsors">
          <div className="band__in">
            <h2 id="sponsors" className="big big--2 sub">
              Sponsors
            </h2>
            <ul className="logos">
              {logos.map((sponsor) => (
                <li key={sponsor.name}>
                  <SponsorFace sponsor={sponsor} />
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {backers.length > 0 ? (
        <section className="band" aria-labelledby="wall">
          <div className="band__in">
            <div className="sub">
              <h2 id="wall" className="big big--2">
                Everyone who has backed Kunai
              </h2>
              <p className="lead">
                In the order they came. A name comes down only if its owner asks.
              </p>
            </div>
            <SponsorWall sponsors={backers} />
          </div>
        </section>
      ) : null}

      <section className="band" id="spots" aria-labelledby="spots-title">
        <div className="band__in">
          <div className="sub">
            <h2 id="spots-title" className="big big--2">
              Give once, or sponsor by the week or month
            </h2>
            <p className="lead">
              {backers.length > 0
                ? "Sponsors appear on this site and in the README, never inside the app."
                : "The wall is empty, so the first name on it could be yours. Sponsors appear on this site and in the README, never inside the app."}
            </p>
          </div>
          <ul className="places">
            {spots.map((spot) => (
              <li key={spot.id} data-spot={spot.id}>
                <div>
                  <h3>{spot.title}</h3>
                  <p className="places__paid">{spot.paid}</p>
                  <p>{spot.gives}</p>
                  <p>{spot.after}</p>
                  {spot.id === "week" ? (
                    <p>
                      The next free week starts Monday,{" "}
                      {weekStart.format(new Date(nextFreeWeek(now)))}.
                    </p>
                  ) : null}
                </div>
                <Placement spot={spot.id} />
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="band" aria-labelledby="how" style={{ paddingTop: 0 }}>
        <div className="band__in">
          <h2 id="how" className="big big--2 sub">
            How your name or logo goes up
          </h2>
          <ul className="rows">
            <li>
              <h3>For the wall</h3>
              <p>
                Give any amount on GitHub and choose Public. Your name is added by hand. Choose
                Private and it is never shown.
              </p>
            </li>
            <li>
              <h3>For a logo</h3>
              <p>
                Ask first, so the spot and the amount are agreed before you pay. Then send your
                name, a link, and an SVG or PNG that reads on both white and black.
              </p>
              <Out href={docsGithubDiscussionsUrl()} className="link">
                Ask about a spot
              </Out>
            </li>
            <li>
              <h3>What nobody can buy</h3>
              <p>
                A sponsor has no say in which sources Kunai tries or what it recommends. Links to
                paying companies are marked as paid.
              </p>
            </li>
          </ul>
        </div>
      </section>

      <section className="band" aria-labelledby="funds" style={{ paddingTop: 0 }}>
        <div className="band__in">
          <div className="sub">
            <h2 id="funds" className="big big--2">
              What it pays for
            </h2>
            <p className="lead">Every feature stays free for everyone. There is no paid tier.</p>
          </div>
          <ul className="rows">
            {SPONSOR_FUNDS.map((item) => (
              <li key={item.title}>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
                <Link href={item.proof.href} className="link">
                  {item.proof.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="band" id="other-ways" aria-labelledby="ways" style={{ paddingTop: 0 }}>
        <div className="band__in">
          <h2 id="ways" className="big big--2 sub">
            Help without paying
          </h2>
          <ul className="rows">
            {supportWays().map((way) => (
              <li key={way.title}>
                <h3>{way.title}</h3>
                <p>{way.body}</p>
                {way.external ? (
                  <Out href={way.href} className="link">
                    {way.cta}
                  </Out>
                ) : (
                  <Link href={way.href} className="link">
                    {way.cta}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </main>
  );
}
